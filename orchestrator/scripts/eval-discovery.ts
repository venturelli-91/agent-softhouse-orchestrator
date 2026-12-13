// How good is what `orch auto` understands before it builds? Plans each idea, then marks the plan against what the owner knows.
// Usage: npm run eval:discovery -- --model <model> [--judge <model>] [--reps 3] [--match <regex>] [--out <folder>] [--controls]
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { backlogMarkdown, decisionsMarkdown, kickoff, specMarkdown } from "../src/auto/kickoff.ts";
import { NodeFailure, runAgent } from "../src/run-agent.ts";
import { controls, type IdeaCase, ideaCases } from "./eval-discovery-cases.ts";
import { judgePrompt, Marks, score } from "./eval-judge.ts";
import { git } from "./fixture.ts";

const { values } = parseArgs({
  options: {
    model: { type: "string" }, judge: { type: "string", default: "claude-sonnet-5-5" }, reps: { type: "string", default: "1" },
    match: { type: "string", default: "" }, out: { type: "string" }, controls: { type: "boolean", default: false },
  },
});
process.env.MODEL_REVIEWER = values.judge;
if (values.model) process.env.MODEL_PLANNER = values.model;
const out = values.out ?? mkdtempSync(join(tmpdir(), "discovery-"));
mkdirSync(out, { recursive: true });
let usd = 0;

async function judge(c: IdeaCase, doc: string) {
  const { output, usage } = await runAgent({ role: "reviewer", files: [], cwd: mkdtempSync(join(tmpdir(), "judge-")), schema: Marks, context: judgePrompt(c, doc) });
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

const cases = ideaCases.filter((c) => new RegExp(values.match).test(c.name));
const jobs = cases.flatMap((c) => Array.from({ length: Number(values.reps) }, (_, i) => ({ c, i })));
type Row = { name: string; heldOut: boolean; lines: number } & Awaited<ReturnType<typeof judge>>;
const rows: Row[] = [];
async function work() {
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    const { c, i } = j;
    const at = join(out, `${c.name.replaceAll(" ", "-")}-${i + 1}`);
    try {
      const idea = { text: c.text, repo: c.files ? "shop" : "", visibility: "private" as const };
      const plan = await kickoff(idea, folder(c), !c.files);
      const doc = [specMarkdown(idea, plan), decisionsMarkdown(plan), backlogMarkdown(plan)].join("\n\n");
      writeFileSync(`${at}.md`, doc);
      const r = await judge(c, doc);
      writeFileSync(`${at}.json`, JSON.stringify(r, null, 1));
      rows.push({ name: c.name, heldOut: !!c.heldOut, lines: plan.backlog.length, ...r });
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
    `${sum(rs, (r) => r.undelivered)} | ${sum(rs, (r) => r.vague)} | ${sum(rs, (r) => r.invented)} | ${rs.map((r) => r.lines).join(" ")} | ${sum(rs, (r) => r.unproved)} |`;
};
console.log("| Case | Runs | Respected | Open | Missed | Failures covered | Undelivered | Vague | Invented | Deliveries | Unproved marks |\n|---|---|---|---|---|---|---|---|---|---|---|");
for (const c of cases) console.log(line(c.heldOut ? `${c.name} (held-out)` : c.name, rows.filter((r) => r.name === c.name)));
console.log(line("**Total**", rows));
// Only the judge: kickoff does not return what it spent.
console.log(`judge US$${usd.toFixed(3)}; documents in ${out}`);
