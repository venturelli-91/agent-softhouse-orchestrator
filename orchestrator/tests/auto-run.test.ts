import assert from "node:assert/strict";
import { test } from "node:test";
import { parseIdea } from "../src/auto/idea.ts";
import { BacklogLine, kickoffDocs, Plan, planMarkdown, requestOf } from "../src/auto/kickoff.ts";

const backlogMarkdown = (p: Plan) => kickoffDocs({ text: "idea", repo: "", visibility: "private" }, p, "", "")["docs/backlog.md"];
import { type Deps, conduct, type IdeaState, type Ticketed } from "../src/auto/run.ts";
import type { Pause } from "../src/auto/policy.ts";
import { Ticket, type T } from "../src/ticket.ts";

const issue = { number: 7, title: "List", body: "", author: { login: "ana" }, labels: [], comments: [] };
const line = (title: string) => ({ title, request: `do ${title}`, criteria: ["it works"] });
const plan = Plan.parse({ name: "my-list", stack: "web" as const, stack_why: "It opens in a browser", problem: "ppp", users: "uuu", scope_in: ["a list"], scope_out: [], stories: [], decisions: [{ title: "Where it runs", context: "one user", decision: "Browser", why: "simple" }], backlog: [line("one"), line("two")] });
const fresh = (): IdeaState => ({ slug: "ana/my-list", dir: "d", created: false, plan: structuredClone(plan), at: 0, held: "", seen: "" });
const none = { answer: "", note: "", noteAt: "", at: "" };
const ans = (answer: string) => ({ ...none, answer, at: "t9" });

// A graph whose tickets go through the given pauses, one per answer, and then end as `end`.
function world(pauses: Record<string, (Pause & { status?: string; failed_node?: string })[]>, over: Partial<Deps> = {}, end: Partial<T> = {}) {
  const said: string[] = [];
  const calls: string[][] = [];
  const tickets = new Map<string, number>();
  let saved: IdeaState | null = null;
  const view = (id: string): Ticketed | null => {
    const n = tickets.get(id);
    if (n === undefined) return null;
    const p = pauses[id]?.[n];
    const ticket = Ticket.parse({ id, request: "r", worktree: "w", base: "b", merge: "auto", evidence: ["pr:https://pr/1"], status: p ? (p.status ?? p.type) : "simulated_deploy", criteria: ["it works"],
      failed_node: p?.failed_node ?? "", history: Array.from({ length: n }, () => ({ node: "x", time: "", result: "", ms: 0 })), ...(p ? {} : end) });
    return { ticket, ...(p ? { pending: p } : {}) };
  };
  const deps: Deps = {
    say: (t) => void said.push(t), finish: () => void said.push("CLOSED"), save: (s) => void (saved = structuredClone(s)), start: async () => fresh(), sync: () => {},
    orch: (...args) => {
      calls.push(args);
      const id = args[0] === "run" ? args[5] : args[1];
      tickets.set(id, args[0] === "run" ? 0 : tickets.get(id)! + 1);
      return { ok: true, out: "" };
    },
    load: async (id) => view(id), risks: () => [], live: () => true, prMerged: () => false, late: () => false, ...over,
  };
  return { deps, said, calls, state: () => saved! };
}
const answers = (calls: string[][]) => calls.filter((c) => c[0] === "approve").map((c) => c[2]);

test("an idea without risk goes from plan to every delivery merged, and the issue closes", async () => {
  const w = world({ "I7-1": [{ type: "approval" }], "I7-2": [{ type: "approval" }] });
  assert.equal(await conduct(issue, null, none, w.deps), "done");
  assert.deepEqual(w.calls.map((c) => c[0]), ["run", "approve", "run", "approve"]);
  assert.match(w.said[0], /Where it runs → \*\*Browser\*\*/);
  assert.equal(w.said.at(-1), "CLOSED");
});

test("a risky delivery waits without an answer, and the owner's ok in a later run moves it on", async () => {
  const w = world({ "I7-1": [{ type: "approval" }] }, { risks: (t) => (t.id === "I7-1" ? ["permissions"] : []) });
  assert.equal(await conduct(issue, null, none, w.deps), "waiting");
  assert.match(w.said.at(-1)!, /permissions[\s\S]*https:\/\/pr\/1/);
  const spoken = w.said.length;
  assert.equal(await conduct(issue, w.state(), none, w.deps), "waiting");
  assert.equal(w.said.length, spoken, "a run without news must not comment again");
  assert.equal(await conduct(issue, w.state(), ans("ok"), w.deps), "done");
  assert.deepEqual(answers(w.calls), ["approve"]);
});

test("merging the held PR on GitHub counts as the answer", async () => {
  const w = world({ "I7-1": [{ type: "approval" }] }, { risks: () => ["cost"] });
  await conduct(issue, null, none, w.deps);
  w.deps.prMerged = () => true;
  assert.equal(await conduct(issue, w.state(), none, w.deps), "done");
});

test("the owner's text reaches the dev as an instruction, and one answer is used only once", async () => {
  const w = world({ "I7-1": [{ type: "approval" }, { type: "approval" }] }, { risks: () => ["cost"] });
  await conduct(issue, null, none, w.deps);
  assert.equal(await conduct(issue, w.state(), ans("use blue"), w.deps), "waiting");
  assert.deepEqual(answers(w.calls), ["use blue"]);
});

test("a node error is retried every time; a run that keeps failing ends and the next run goes on", async () => {
  const boom = { type: "escalation", status: "escalated", failed_node: "qa", reason: "qa: timeout" };
  let calls = 0;
  const w = world({ "I7-1": Array.from({ length: 60 }, () => boom) }, { late: () => ++calls > 40 });
  assert.equal(await conduct(issue, null, none, w.deps), "later");
  assert.ok(answers(w.calls).length > 20 && answers(w.calls).every((a) => a === "retry"));
  assert.equal(w.state().held, "");
});

test("a usage limit stops quietly and the next run continues the same ticket", async () => {
  const w = world({ "I7-1": [{ type: "escalation", status: "escalated", failed_node: "dev", reason: "dev: daily token cap reached" }] });
  assert.equal(await conduct(issue, null, none, w.deps), "later");
  assert.equal(w.said.length, 1);
  assert.equal(w.state().held, "");
});

test("the run after a usage limit tries the same ticket again instead of stopping for good", async () => {
  const w = world({ "I7-1": [{ type: "escalation", status: "escalated", failed_node: "dev", reason: "dev: daily token cap reached" }] });
  await conduct(issue, null, none, w.deps);
  assert.equal(await conduct(issue, w.state(), none, w.deps), "done");
  assert.deepEqual(answers(w.calls), ["retry"]);
});

const limited = { type: "escalation", status: "escalated", failed_node: "dev", reason: "dev: daily token cap reached" };

test("a comment made while a ticket is under way goes to that ticket now", async () => {
  const w = world({ "I7-1": [limited] });
  await conduct(issue, null, none, w.deps);
  await conduct(issue, w.state(), ans("prefer green"), w.deps);
  assert.deepEqual(answers(w.calls), ["prefer green"]);
  assert.ok(w.calls.filter((c) => c[0] === "run").every((c) => !c[1].includes("prefer green")), "never moved to another delivery");
  assert.ok(w.said.every((t) => !/próxima entrega/.test(t)));
  assert.match(w.said.join("\n"), /prefer green/);
});

test("a comment made before any ticket of the delivery starts is a criterion of that delivery", async () => {
  const w = world({});
  await conduct(issue, fresh(), ans("prefer green"), w.deps);
  assert.match(w.calls[0][1], /wins over the text above:\nprefer green/);
  assert.deepEqual(w.calls[0].slice(-2), ["--criteria", "prefer green"]);
  assert.doesNotMatch(w.calls[1].join(" "), /prefer green/);
});

test("an instruction about the orchestrator itself is answered with where to change it, not sent to the dev", async () => {
  const w = world({ "I7-1": [limited] });
  await conduct(issue, null, none, w.deps);
  await conduct(issue, w.state(), ans("aumente o limite de tokens"), w.deps);
  assert.ok(w.calls.every((c) => !c.join(" ").includes("aumente")));
  assert.match(w.said.join("\n"), /TOKEN_BUDGET_TICKET[\s\S]*TOKEN_CAP_DAILY/);
});

test("cancelar while nothing waits cancels the ticket under way", async () => {
  const w = world({ "I7-1": [limited] });
  await conduct(issue, null, none, w.deps);
  await conduct(issue, w.state(), ans("cancelar"), w.deps);
  assert.deepEqual(answers(w.calls), ["abort"]);
});

test("a delivery shows each instruction of the owner next to the commit and the test that prove it", async () => {
  const end = { criteria: ["it works", "Owner instruction: use blue"], evidence: ["pr:https://pr/1", "commit:abc123"],
    criteria_tests: [{ criterion: "Owner instruction: use blue", test: "test/ui.test.ts::button is blue" }] };
  const w = world({ "I7-1": [{ type: "approval" }] }, {}, end);
  await conduct(issue, null, none, w.deps);
  assert.match(w.said.join("\n"), /\| Você pediu \| Commit \| Teste que prova \|[\s\S]*\| use blue \| abc123 \| test\/ui\.test\.ts::button is blue \|/);
});

test("defaults taken for open questions are told to the owner", async () => {
  const w = world({ "I7-1": [{ type: "discovery", questions: [{ question: "Which color?", default: "blue" }] }] });
  await conduct(issue, null, none, w.deps);
  assert.ok(w.said.some((t) => t.includes("Which color? → **blue**")));
});

test("a ticket that cannot start reports why and waits", async () => {
  const w = world({}, { load: async () => null, orch: () => ({ ok: false, out: "base is red before any agent ran" }) });
  assert.equal(await conduct(issue, null, none, w.deps), "waiting");
  assert.match(w.said.at(-1)!, /base is red/);
});

test("a change asked after a failed start goes into the new request", async () => {
  const w = world({});
  let ready = false;
  const { load, orch } = w.deps;
  w.deps.load = async (id) => (ready ? load(id) : null);
  w.deps.orch = (...a) => (ready ? orch(...a) : { ok: false, out: "base is red" });
  await conduct(issue, null, none, w.deps);
  ready = true;
  await conduct(issue, w.state(), ans("skip the login part"), w.deps);
  assert.match(w.calls[0][1], /skip the login part/);
});

test("a repo that keeps the merge with the owner waits for it before the next delivery", async () => {
  const w = world({ "I7-1": [{ type: "approval" }], "I7-2": [{ type: "approval" }] }, {}, { merge: "pr" });
  assert.equal(await conduct(issue, null, none, w.deps), "waiting");
  assert.equal(w.calls.filter((c) => c[0] === "run").length, 1);
});

test("a degraded deploy is rolled back and the idea waits", async () => {
  const w = world({ "I7-1": [{ type: "approval" }] }, {}, { status: "deployed", summary: "deploy degraded: http 500; incident INC-1 opened, rollback proposed -> orch rollback INC-1" });
  assert.equal(await conduct(issue, null, none, w.deps), "waiting");
  assert.deepEqual(w.calls.at(-1), ["rollback", "INC-1"]);
  assert.match(w.said.at(-1)!, /versão anterior/);
});

test("an ok given to an error does not approve the risky merge that comes next", async () => {
  const w = world({ "I7-1": [{ type: "approval" }] }, { risks: () => ["permissions"] });
  w.deps.orch("run", "r", "--repo", "d", "--id", "I7-1");
  assert.equal(await conduct(issue, { ...fresh(), held: "error" }, ans("ok"), w.deps), "waiting");
  assert.deepEqual(answers(w.calls), []);
  assert.match(w.said.at(-1)!, /permissions/);
});

test("an answer is kept when the delivery could not start", async () => {
  const w = world({}, { sync: () => { throw new Error("network"); } });
  const held = { ...fresh(), held: "start" };
  await assert.rejects(conduct(issue, held, ans("ok"), w.deps), /network/);
  assert.throws(() => w.state().seen, "nothing was saved, so the next run reads the answer again");
});

test("after a failed deploy nothing starts until the owner answers", async () => {
  const w = world({ "I7-1": [{ type: "approval" }] }, { prMerged: () => true }, { status: "deployed", summary: "deploy degraded: http 500; incident INC-1 opened, rollback proposed -> orch rollback INC-1" });
  await conduct(issue, null, none, w.deps);
  const runs = w.calls.length;
  assert.equal(await conduct(issue, w.state(), none, w.deps), "waiting");
  assert.equal(w.calls.length, runs);
});

test("a change asked while a merge is the owner's becomes the delivery right after it, told on the issue", async () => {
  const w = world({ "I7-1": [{ type: "approval" }] }, {}, { merge: "pr" });
  await conduct(issue, null, none, w.deps);
  assert.equal(await conduct(issue, w.state(), ans("make it green"), w.deps), "waiting");
  const s = w.state();
  assert.equal(s.note ?? "", "");
  assert.equal(s.plan.backlog.length, 3);
  assert.match(w.said.at(-1)!, /entrega 2[\s\S]*make it green[\s\S]*merge/);
  await conduct(issue, w.state(), ans("and bigger"), w.deps);
  assert.deepEqual(w.state().plan.backlog.slice(1, 3).map((l) => l.criteria), [["Owner instruction: make it green"], ["Owner instruction: and bigger"]], "in the order asked");
  w.deps.prMerged = () => true;
  await conduct(issue, w.state(), none, w.deps);
  const run = w.calls.find((c) => c[0] === "run" && c[5] === "I7-2")!;
  assert.deepEqual(run.slice(-2), ["--criteria", "make it green"], "the follow-up starts with the instruction as an owner criterion");
});

test("an instruction at a held promote becomes a follow-up and the promote keeps waiting", async () => {
  const w = world({ "I7-1": [{ type: "promote" }] }, { risks: () => ["permissions"] });
  w.deps.orch("run", "r", "--repo", "d", "--id", "I7-1");
  assert.equal(await conduct(issue, { ...fresh(), held: "promote" }, ans("use blue"), w.deps), "waiting");
  assert.deepEqual(answers(w.calls), []);
  assert.deepEqual(w.state().plan.backlog[1].criteria, ["Owner instruction: use blue"]);
  assert.equal(w.state().held, "promote");
  assert.match(w.said.at(-1)!, /produção ainda espera o seu `ok`/);
  await conduct(issue, w.state(), { ...ans("abort: keep the old layout"), at: "t10" }, w.deps);
  assert.deepEqual(w.state().plan.backlog[2].criteria, ["Owner instruction: abort: keep the old layout"]);
});

test("a message that also mentions the token limit still sends the rest to the dev", async () => {
  const w = world({ "I7-1": [limited] });
  await conduct(issue, null, none, w.deps);
  await conduct(issue, w.state(), ans("deixe o botão azul\n\naumente o limite de tokens"), w.deps);
  assert.deepEqual(answers(w.calls), ["deixe o botão azul"]);
  assert.match(w.said.join("\n"), /TOKEN_BUDGET_TICKET/);
});

test("an instruction is not given as a discovery answer, and a cancel does not leak into the next delivery", async () => {
  const w = world({ "I7-1": [{ type: "discovery", questions: [] }, { type: "approval" }] }, { risks: () => [] });
  const s = { ...fresh(), note: "use blue" };
  w.deps.orch("run", "r", "--repo", "d", "--id", "I7-1");
  await conduct(issue, s, none, w.deps);
  assert.deepEqual(answers(w.calls), ["approve", "use blue"]);
  const v = world({});
  v.deps.orch("run", "r", "--repo", "d", "--id", "I7-1");
  v.deps.load = (() => { const l = v.deps.load; let n = 0; return async (id: string) => { const x = await l(id); if (x && id === "I7-1" && n++ === 0) x.ticket.status = "deploying"; return x; }; })();
  await conduct(issue, fresh(), ans("cancelar"), v.deps);
  assert.ok(v.calls.some((c) => c[0] === "run" && c[5] === "I7-2"), "the next delivery still starts");
});

test("a graph that never stops asking ends the run without waiting for the owner", async () => {
  let calls = 0;
  const w = world({ "I7-1": Array.from({ length: 40 }, () => ({ type: "host_review" })) }, { late: () => ++calls > 30 });
  assert.equal(await conduct(issue, null, none, w.deps), "later");
});

const form = (idea: string, repo: string, vis: string) => `### Ideia\n\n${idea}\n\n### Repositório\n\n${repo}\n\n### Visibilidade\n\n${vis}`;

test("the form gives the idea, the repo and the visibility", () => {
  assert.deepEqual(parseIdea({ title: "T", body: form("A list\n\n### Extra\n\nmore", "_No response_", "Privado") }, "ana"), { text: "T\n\nA list\n\n### Extra\n\nmore", repo: "", visibility: "private" });
  assert.deepEqual(parseIdea({ title: "T", body: form("x", "https://github.com/Ana/shop", "Público") }, "ana"), { text: "T\n\nx", repo: "shop", visibility: "public" });
  assert.deepEqual(parseIdea({ title: "T", body: "free text, make it público" }, "ana"), { text: "T\n\nfree text, make it público", repo: "", visibility: "private" });
});

test("a comment made before the start joins the idea and leaves the form answers alone", () => {
  assert.deepEqual(parseIdea({ title: "T", body: form("x", "_No response_", "Público") }, "ana", ["also in blue"]), { text: "T\n\nx\n\nalso in blue", repo: "", visibility: "public" });
});

test("a repo of someone else or an odd name is refused", () => {
  assert.throws(() => parseIdea({ title: "T", body: form("x", "eve/shop", "Privado") }, "ana"), /must belong to ana/);
  assert.throws(() => parseIdea({ title: "T", body: form("x", "--upload", "Privado") }, "ana"), /not a repository name/);
});

test("a plan the owner approved is not told twice, and each predicted failure becomes something to deliver", async () => {
  const w = world({});
  w.deps.start = async () => ({ ...fresh(), created: true, approved: true });
  await conduct(issue, null, none, w.deps);
  assert.match(w.said[0], /Criei o repositório[\s\S]*entrega 1 de 2/);
  assert.doesNotMatch(w.said[0], /Decidi por você/);
  const request = requestOf(BacklogLine.parse({ title: "One", request: "do it", criteria: ["works"], failures: [{ when: "When the folder is empty", then: "it stops with a message" }] }));
  assert.match(request, /Done when:\n- works\n- When the folder is empty: it stops with a message/);
});

test("a delivery that uses AI carries its examples, its minimum and the command that measures it", () => {
  const ai = { good: "names the complaint", examples: ["a", "b", "c"].map((x) => ({ input: `review ${x}`, expected: `reply ${x}` })), examples_from: "invented", min_score: 90 };
  const l = BacklogLine.parse({ title: "Drafts", request: "draft it", criteria: ["works"] });
  const withAi = Plan.parse({ ...plan, backlog: [{ ...l, ai }] });
  for (const text of [requestOf(withAi.backlog[0]), backlogMarkdown(withAi)]) {
    for (const part of ["names the complaint", "review c", "exits with an error below 90%", "no test calls the real model", "without a model key"]) assert.ok(text.includes(part), part);
  }
  assert.match(planMarkdown(withAi), /Minimum: 90% of the examples/);
  const leaky = { ...ai, examples: [{ input: "maria@shop.com, (11) 98765-4321, CPF 123.456.789-09, order 2026-12-14", expected: "ok." }, ...ai.examples] };
  for (const text of [requestOf({ ...l, ai: leaky }), backlogMarkdown({ ...withAi, backlog: [{ ...l, ai: leaky }] })]) {
    assert.doesNotMatch(text, /maria|98765|789-09/);
    assert.match(text, /2026-12-14/);
  }
  assert.match(requestOf(withAi.backlog[0]), /`evals\/private\/`, which git ignores/);
  const plain = Plan.parse({ ...plan, backlog: [l] });
  assert.doesNotMatch(requestOf(plain.backlog[0]) + backlogMarkdown(plain) + planMarkdown(plain), /evals|AI answers/);
});

test("a delivery saved before goal, scope and dependencies existed still becomes a request", () => {
  const old = { title: "Old", request: "saved before", criteria: ["works"] } as unknown as Parameters<typeof requestOf>[0];
  assert.equal(requestOf(old), "Old\n\nsaved before\n\nDone when:\n- works");
  const all = Plan.parse({ ...plan, backlog: [line("one"), { ...line("two"), goal: "the list sorts", depends_on: [1], scope_out: ["drag and drop"], risks: ["touches_schema"] }] }).backlog;
  assert.match(requestOf(all[1], all), /Goal: the list sorts\n\nDepends on: 1\. one\n\nOut of scope:\n- drag and drop\n\nRisk flags: touches_schema/);
});

test("the decisions of a spec are told to the owner when it goes on, and shown when it waits", async () => {
  const decisions = [{ title: "Drop the old table", decision: "drop it", why: "unused", risky: true }];
  const on = world({ "I7-1": [{ type: "spec", decisions }] }, { live: () => false });
  await conduct(issue, null, none, on.deps);
  assert.ok(on.said.some((t) => t.includes("Drop the old table → **drop it**. unused")));
  const held = world({ "I7-1": [{ type: "spec", decisions }] });
  assert.equal(await conduct(issue, null, none, held.deps), "waiting");
  assert.match(held.said.at(-1)!, /Drop the old table → \*\*drop it\*\*/);
});
