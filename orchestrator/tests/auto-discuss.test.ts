import assert from "node:assert/strict";
import { test } from "node:test";
import { alone, conversation, discuss, MAX_ROUNDS, planParts, type Round, type Talk, type TalkDeps } from "../src/auto/discuss.ts";
import { kickoffDocs, Plan, planMarkdown } from "../src/auto/kickoff.ts";

const idea = { text: "Quero um aviso de lead novo", repo: "", visibility: "private" as const };
const plan = Plan.parse({ name: "lead-alert", problem: "ppp", users: "uuu", scope_in: ["alert"], backlog: [{ title: "Alert", request: "do it", criteria: ["it works"] }] });
const q = (question: string) => ({ question, why: "it changes the filter", default: "all of them" });
const round = (...questions: string[]): Round => ({ understood: "You want an alert", questions: questions.map(q), ready: !questions.length });
const none = { answer: "", note: "", noteAt: "", at: "" };
let clock = 0;
const says = (answer: string) => ({ ...none, answer, at: `t${++clock}` });

function world(rounds: Round[], over: Partial<TalkDeps> = {}) {
  const said: string[] = [];
  const planned: { free: boolean; talk: string }[] = [];
  let saved: Talk | null = null;
  let asks = 0;
  const deps: TalkDeps = {
    say: (t) => void said.push(t), save: (t) => void (saved = structuredClone(t)),
    ask: async () => rounds[asks++] ?? round(),
    plan: async (t, free) => (planned.push({ free, talk: conversation(t) }), plan),
    translate: async (m) => m, ...over,
  };
  return { said, planned, deps, asks: () => asks, talk: () => saved, step: (s = none) => discuss(idea, saved, s, deps) };
}

test("answers open the next round, then the PRD waits for an ok, and only then there is something to build", async () => {
  const w = world([round("Which leads?"), round("At what time?")]);
  assert.equal((await w.step()).do, "wait");
  assert.match(w.said[0], /O que entendi[\s\S]*Which leads\?[\s\S]*Recomendo: all of them/);
  assert.equal((await w.step(says("only above 5k"))).do, "wait");
  assert.match(w.said[1], /rodada 2[\s\S]*At what time\?/);
  assert.equal((await w.step(says("ok"))).do, "wait");
  assert.match(w.said[2], /Nada foi criado ainda/);
  assert.match(w.planned[0].talk, /Which leads\?[\s\S]*only above 5k[\s\S]*At what time\?[\s\S]*yes to every recommended/);
  const end = await w.step(says("ok"));
  assert.deepEqual([end.do, end.do === "build" && end.approved, w.said.length], ["build", true, 3]);
});

test("a run without news says nothing and calls no model", async () => {
  const w = world([round("Which leads?")]);
  await w.step();
  assert.equal((await w.step()).do, "wait");
  assert.deepEqual([w.said.length, w.asks(), w.planned.length], [1, 1, 0]);
});

test("a clear change goes straight to the plan, which still waits", async () => {
  const w = world([round()]);
  assert.equal((await w.step()).do, "wait");
  assert.equal(w.planned.length, 1);
  assert.match(w.said[0], /Responda `ok`/);
});

test("the rounds end even if the agent never stops asking", async () => {
  const w = world(Array.from({ length: 9 }, () => round("And?")));
  await w.step();
  for (let i = 0; i < MAX_ROUNDS; i++) await w.step(says("yes"));
  assert.deepEqual([w.asks(), w.planned.length], [MAX_ROUNDS, 1]);
});

test("a change asked after the PRD gives a new PRD, and the first one can no longer be approved by accident", async () => {
  const w = world([round()]);
  await w.step();
  assert.equal((await w.step(says("use Telegram"))).do, "wait");
  assert.match(w.planned[1].talk, /use Telegram[\s\S]*The plan you showed last/);
  assert.equal((await w.step(says("ok"))).do, "build");
});

test("an ok written before our comment does not approve the PRD", async () => {
  const w = world([round()]);
  await w.step();
  assert.equal((await w.step({ ...none, note: "ok", noteAt: "n1" })).do, "wait");
  assert.equal(w.planned.length, 2);
});

test("a comment added while the questions are open is kept and asks nothing new", async () => {
  const w = world([round("Which leads?")]);
  await w.step();
  await w.step({ ...none, note: "it is for the sales team", noteAt: "n1" });
  assert.deepEqual([w.said.length, w.asks()], [1, 1]);
  await w.step(says("ok"));
  assert.match(w.planned[0].talk, /sales team/);
});

test("`decide por mim` stops the questions, keeps the answers given and does not wait for an approval", async () => {
  const w = world([round("Which leads?"), round("At what time?")]);
  await w.step();
  await w.step(says("only above 5k"));
  const end = await w.step(says("Decide por mim"));
  assert.deepEqual([end.do, end.do === "build" && end.approved, w.planned[0].free], ["build", false, true]);
  assert.match(w.planned[0].talk, /only above 5k/);
  assert.ok(alone("Faz um site. Decida tudo por mim."));
  assert.ok(!alone("Não decida por mim, quero responder."));
});

test("cancelling ends the idea before anything is created", async () => {
  const w = world([round("Which leads?")]);
  await w.step();
  assert.equal((await w.step(says("cancelar"))).do, "cancel");
});

test("a plan limit in the middle keeps the answer unread for the next run", async () => {
  let up = false;
  const w = world([round("Which leads?")], { plan: async () => { if (!up) throw new Error("usage limit reached"); return plan; } });
  await w.step();
  const before = structuredClone(w.talk());
  await assert.rejects(w.step(says("ok")), /usage limit/);
  assert.deepEqual(w.talk(), before);
  up = true;
  assert.equal((await w.step(says("ok"))).do, "wait");
});

test("a plan saved before decision records still builds, and its questions stay readable", async () => {
  const old = { ...plan, decisions: [{ question: "Which channel?", decision: "E-mail", why: "the owner reads it" }] } as Record<string, unknown>;
  for (const k of ["requirements", "trade_offs"]) delete old[k];
  const saved = { talking: true, idea, log: [], rounds: 1, open: [], seen: "t0", plan: old } as unknown as Talk;
  const built = await discuss(idea, saved, says("ok"), world([]).deps);
  assert.equal(built.do, "build");
  const p = (built as { plan: Plan }).plan;
  assert.equal(p.decisions[0].title, "Which channel?");
  assert.ok(Object.keys(kickoffDocs(idea, p, "", "")).includes("docs/decisions/which-channel.md"));
  assert.match(planMarkdown(p), /Which channel\? \*\*E-mail\*\*/);
});

test("a plan of many deliveries goes in parts under the comment limit, each translated alone, and only the last asks for the ok", async () => {
  const line = (i: number) => ({ title: `Delivery ${i + 1}`, request: "r".repeat(300), criteria: ["c".repeat(400), "d".repeat(400)],
    goal: "g".repeat(300), value: "v".repeat(300), scope_in: ["s".repeat(300)], scope_out: ["o".repeat(300)], depends_on: i ? [i, 99] : [] });
  const big = Plan.parse({ ...plan, backlog: Array.from({ length: 60 }, (_, i) => line(i)) });
  assert.equal(big.backlog.at(-1)?.depends_on.length, 2, "the schema keeps what the model wrote");
  const sizes: number[] = [];
  const w = world([], { plan: async () => big, translate: async (m) => (sizes.push(m.length), m) });
  await w.step(says("decide nothing, show me"));
  const parts = planParts(planMarkdown(big));
  assert.ok(parts.length > 2);
  assert.equal(w.said.length, parts.length);
  assert.ok(sizes.every((n) => n <= 21_000), String(sizes));
  assert.ok(w.said.every((c) => c.length < 60_000));
  assert.match(w.said[0], /^\*\*Plano, parte 1 de \d+\*\*/);
  assert.equal(w.said.filter((c) => /Nada foi criado ainda/.test(c)).length, 1);
  assert.match(w.said.at(-1)!, /Nada foi criado ainda/);
  assert.equal(parts.join("\n").replace(/\s+/g, ""), planMarkdown(big).replace(/\s+/g, ""), "no line is lost between parts");
});
