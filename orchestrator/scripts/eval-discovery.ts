// How good is what `orch auto` understands before it builds? Talks each idea through with a simulated owner, then marks the plan against what they know.
// --alone: no questions, as when the owner writes "decide por mim".
// Tiers: --model runs discovery + planner (the complex part) and defaults to Opus; --judge marks and defaults to Sonnet; --owner plays the CEO and defaults to Haiku.
// Usage: npm run eval:discovery -- --model <model> [--judge <model>] [--owner <model>] [--reps 3] [--match <regex>] [--out <folder>] [--controls]
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { askRound, discuss, makePlan, type Talk } from "../src/auto/discuss.ts";
import { backlogMarkdown, decisionsMarkdown, type Plan, specMarkdown } from "../src/auto/kickoff.ts";
import { NodeFailure, runAgent } from "../src/run-agent.ts";
import { controls, type IdeaCase, ideaCases } from "./eval-discovery-cases.ts";
import { judgePrompt, Marks, ownerPrompt, Reply, score } from "./eval-judge.ts";
import { git } from "./fixture.ts";

const { values } = parseArgs({
  options: {
    model: { type: "string", default: "claude-opus-5-5" }, judge: { type: "string", default: "claude-sonnet-5-5" }, owner: { type: "string", default: "claude-haiku-5-5" }, reps: { type: "string", default: "1" },
    match: { type: "string", default: "" }, out: { type: "string" }, controls: { type: "boolean", default: false }, alone: { type: "boolean", default: false },
  },
});
process.env.MODEL_REVIEWER = values.judge;
process.env.MODEL_OWNER = values.owner;
if (values.model) process.env.MODEL_PLANNER = process.env.MODEL_DISCOVERY = values.model;
const out = values.out ?? mkdtempSync(join(tmpdir(), "discovery-"));
mkdirSync(out, { recursive: true });
let usd = 0;

async function judge(c: IdeaCase, doc: string, told = "") {
  const { output, usage } = await runAgent({ role: "reviewer", files: [], cwd: mkdtempSync(join(tmpdir(), "judge-")), schema: Marks, context: judgePrompt(c, doc, told) });
  usd += usage.cost_usd;
  return { marks: output, ...score(c, doc, output) };
}

if (values.controls) {
  let wrong = 0;
  for (const k of controls)
    for (let i = 0; i < Number(values.reps); i++) {
      const r = await judge(ideaCases.find((c) => c.name === k.of)!, k.doc);
      const ok = String(r.decisions) === String(k.decisions) && String(r.failures) === String(k.failures);
      wrong += +!ok;
      console.log(`${ok ? "OK" : "WRONG"} ${k.name}: ${r.decisions.join(",")} | ${r.failures.join(",")} | vague ${r.vague}, undelivered ${r.undelivered}, invented ${r.invented}`);
    }
  console.log(`US$${usd.toFixed(3)}`);
  process.exit(wrong ? 1 : 0);
}

function folder(c: IdeaCase): string {
  const dir = mkdtempSync(join(tmpdir(), "idea-"));
  for (const [f, text] of Object.entries(c.files ?? {})) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  if (c.files) {
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
  }
  return dir;
}

const none = { answer: "", note: "", noteAt: "", at: "" };
// The same code the issue goes through, with the comments answered here.
async function talk(c: IdeaCase, at: string): Promise<{ plan: Plan; asked: number; rounds: number; known: number; told: string }> {
  const dir = folder(c);
  const idea = { text: values.alone ? `${c.text}\n\nDecide por mim.` : c.text, repo: c.files ? "shop" : "", visibility: "private" as const };
  const log: string[] = [];
  let saved: Talk | null = null;
  let [asked, known, n] = [0, 0, 0];
  let said = none;
  for (;;) {
    const r = await discuss(idea, saved, said, {
      say: (t) => void log.push(t), save: (t) => void (saved = structuredClone(t)), ask: (t) => askRound(t, dir, !c.files),
      plan: (t, free) => makePlan(t, dir, !c.files, free), translate: async (m) => m,
    });
    writeFileSync(`${at}.talk.md`, log.join("\n\n=====\n\n"));
    if (r.do === "build") return { plan: r.plan, asked, rounds: saved ? (saved as Talk).rounds : 0, known, told: saved ? (saved as Talk).log.join("\n\n") : "" };
    const t = saved as Talk | null;
    if (!t) throw new Error("the conversation stopped without saving");
    let answer = "ok";
    if (!t.plan) {
      const questions = t.open.map((q, i) => `${i + 1}. ${q.question} (recommended: ${q.default})`).join("\n");
      const { output, usage } = await runAgent({ role: "owner", files: [], cwd: mkdtempSync(join(tmpdir(), "owner-")), schema: Reply, context: ownerPrompt(c, questions) });
      usd += usage.cost_usd;
      asked += t.open.length;
      known += output.already_known.length;
      answer = output.answers.map((a) => `${a.question}. ${a.answer}`).join("\n");
      log.push(`OWNER:\n${answer}`);
    }
    said = { ...none, answer, at: `t${++n}` };
  }
}

const cases = ideaCases.filter((c) => new RegExp(values.match).test(c.name));
const jobs = cases.flatMap((c) => Array.from({ length: Number(values.reps) }, (_, i) => ({ c, i })));
type Row = { name: string; heldOut: boolean; lines: number; asked: number; rounds: number; known: number } & Awaited<ReturnType<typeof judge>>;
const rows: Row[] = [];
async function work() {
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    const { c, i } = j;
    const at = join(out, `${c.name.replaceAll(" ", "-")}-${i + 1}`);
    try {
      const idea = { text: c.text, repo: c.files ? "shop" : "", visibility: "private" as const };
      const { plan, told, ...spoken } = await talk(c, at);
      const doc = [specMarkdown(idea, plan), decisionsMarkdown(plan), backlogMarkdown(plan)].join("\n\n");
      writeFileSync(`${at}.md`, doc);
      const r = await judge(c, doc, told);
      writeFileSync(`${at}.json`, JSON.stringify(r, null, 1));
      rows.push({ name: c.name, heldOut: !!c.heldOut, lines: plan.backlog.length, ...spoken, ...r });
    } catch (e) {
      if (!(e instanceof NodeFailure)) throw e;
      console.log(`FAIL ${c.name} ${i + 1}: ${e.message}`);
    }
  }
}
await Promise.all(Array.from({ length: 4 }, work));

const sum = (rs: Row[], f: (r: Row) => number) => rs.reduce((a, r) => a + f(r), 0);
const line = (name: string, rs: Row[]) => {
  const all = sum(rs, (r) => r.decisions.length);
  const is = (m: string) => sum(rs, (r) => r.decisions.filter((d) => d === m).length);
  return `| ${name} | ${rs.length} | ${is("respected")}/${all} | ${is("open")}/${all} | ${is("missed")}/${all} | ${sum(rs, (r) => r.failures.filter(Boolean).length)}/${sum(rs, (r) => r.failures.length)} | ` +
    `${sum(rs, (r) => r.undelivered)} | ${sum(rs, (r) => r.vague)} | ${sum(rs, (r) => r.invented)} | ${rs.map((r) => r.lines).join(" ")} | ${sum(rs, (r) => r.asked)} | ${sum(rs, (r) => r.rounds)} | ${sum(rs, (r) => r.known)} | ${sum(rs, (r) => r.unproved)} |`;
};
console.log("| Case | Runs | Respected | Open | Missed | Failures covered | Undelivered | Vague | Invented | Deliveries | Questions | Rounds | Asked what was known | Unproved marks |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
for (const c of cases) console.log(line(c.heldOut ? `${c.name} (held-out)` : c.name, rows.filter((r) => r.name === c.name)));
console.log(line("**Total**", rows));
// Only the judge and the simulated owner: the calls under test do not return what they spent.
console.log(`judge and owner US$${usd.toFixed(3)}; documents in ${out}`);
