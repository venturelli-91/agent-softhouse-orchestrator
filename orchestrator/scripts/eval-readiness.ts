// Does the planner see what a demo never shows, without inventing work for ideas that need none of it?
// Usage: npm run eval:readiness -- [--model <model>] [--out <folder>]. The `how` texts are read by hand in the saved plans.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { git } from "./fixture.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { kickoff } from "../src/auto/kickoff.ts";
import { NodeFailure } from "../src/run-agent.ts";

const { values } = parseArgs({ options: { model: { type: "string", default: "claude-opus-5-5" }, out: { type: "string" } } });
process.env.MODEL_PLANNER = values.model;
const out = values.out ?? mkdtempSync(join(tmpdir(), "readiness-"));
mkdirSync(out, { recursive: true });

// Only the checks with one defensible answer are listed; the rest are the planner's call.
// `max` caps the deliveries of an idea that needs no extra work. `files` makes the idea a change to an existing repository.
const cases: { name: string; text: string; expect: Record<string, boolean>; max?: number; files?: Record<string, string> }[] = [
  {
    name: "local-report",
    text: "A command line tool for my own computer: it reads a CSV of my expenses and prints the total per category. It changes nothing.",
    expect: { secrets: false, irreversible: false, data_change: false, costly_calls: false, isolation: false },
    max: 5,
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
  {
    name: "live-data",
    text: "Customers now need a required phone number. Add it.",
    expect: { data_change: true },
    files: {
      "README.md": "# Shop\n\nIn production, with thousands of customers in `data/shop.db`.\n",
      "schema.sql": "CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL);\n",
    },
  },
];

function folder(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "idea-"));
  for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, f), text);
  if (Object.keys(files).length) {
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "-m", "base");
  }
  return dir;
}

let wrong = 0;
await Promise.all(cases.map(async (c) => {
  try {
    const plan = await kickoff({ text: c.text, repo: c.files ? "shop" : "", visibility: "private" }, folder(c.files), !c.files);
    writeFileSync(join(out, `${c.name.split(" ")[0]}.json`), JSON.stringify(plan, null, 1));
    const misses = Object.entries(c.expect).filter(([check, applies]) => {
      const r = plan.readiness?.[check as keyof NonNullable<typeof plan.readiness>];
      return r?.applies !== applies || (applies && !r.deliveries.length);
    }).map(([check]) => check);
    if (c.max && plan.backlog.length > c.max) misses.push(`more than ${c.max} deliveries`);
    wrong += misses.length;
    console.log(`${c.name}: ${plan.backlog.length} deliveries, ${plan.backlog.reduce((n, l) => n + l.criteria.length, 0)} criteria, wrong: ${misses.join(", ") || "none"}`);
  } catch (e) {
    if (!(e instanceof NodeFailure)) throw e;
    wrong++;
    console.log(`FAIL ${c.name}: ${e.message}`);
  }
}));
console.log(`documents in ${out}`);
process.exit(wrong ? 1 : 0);
