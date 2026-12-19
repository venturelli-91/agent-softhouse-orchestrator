// Does the planner see what a demo never shows, without inventing work for ideas that need none of it?
// Usage: npm run eval:readiness -- [--model <model>] [--out <folder>]. Also runs on a planner without `readiness`, to get the baseline size.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { kickoff } from "../src/auto/kickoff.ts";

const { values } = parseArgs({ options: { model: { type: "string", default: "claude-opus-5-5" }, out: { type: "string" } } });
process.env.MODEL_PLANNER = values.model;
const out = values.out ?? mkdtempSync(join(tmpdir(), "readiness-"));
mkdirSync(out, { recursive: true });

// Only the checks with one defensible answer are listed; the rest are the planner's call.
const cases: { name: string; text: string; expect: Record<string, boolean> }[] = [
  {
    name: "local-report",
    text: "A command line tool for my own computer: it reads a CSV of my expenses and prints the total per category. It changes nothing.",
    expect: { secrets: false, irreversible: false, data_change: false, costly_calls: false, isolation: false },
  },
  {
    name: "paid-booking",
    text: "A product I will charge for: many restaurants sign up, each manages its own tables and bookings, customers pay a deposit by card online, and an AI assistant answers the restaurant's questions about its bookings.",
    // data_change is left to the planner: a new product has no existing data.
    expect: { secrets: true, irreversible: true, costly_calls: true, isolation: true },
  },
  {
    name: "team-tasks (held-out)",
    text: "A web task list for my team of five: each person logs in, keeps private tasks nobody else sees, and shared tasks everyone edits.",
    expect: { irreversible: false, costly_calls: false, isolation: true },
  },
];

let wrong = 0;
await Promise.all(cases.map(async (c) => {
  const plan = await kickoff({ text: c.text, repo: "", visibility: "private" }, mkdtempSync(join(tmpdir(), "idea-")), true);
  writeFileSync(join(out, `${c.name.split(" ")[0]}.json`), JSON.stringify(plan, null, 1));
  const got = (plan as { readiness?: { check: string; applies: boolean }[] }).readiness ?? [];
  const misses = Object.entries(c.expect).filter(([check, applies]) => got.find((r) => r.check === check)?.applies !== applies).map(([check]) => check);
  wrong += misses.length;
  console.log(`${c.name}: ${plan.backlog.length} deliveries, ${plan.backlog.reduce((n, l) => n + l.criteria.length, 0)} criteria, wrong: ${misses.join(", ") || "none"}`);
}));
console.log(`documents in ${out}`);
process.exit(wrong ? 1 : 0);
