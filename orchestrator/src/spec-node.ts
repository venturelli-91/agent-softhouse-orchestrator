// Delivery spec: before any code, the tech lead reads the repository as it stands and writes what changes, the tests that prove it
// and how a person checks it. Dev, reviewer and QA work from it; its tests become criteria the existing evidence check enforces.
// Code renders it as docs/specs/<NN>-<title>.md, committed right after the dev's verified commit, so the ticket's base never moves.
import { lstatSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { noCode, paged, slug } from "./auto/docs-render.ts";
import { guarded, log, rulesBlock, sh, ticketData } from "./graph-kit.ts";
import { secretPaths } from "./guardrails.ts";
import { riskRules } from "./risk-rules.ts";
import { runAgent } from "./run-agent.ts";
import { stripControl } from "./ticket-store.ts";
import { isCritical, type T } from "./ticket.ts";

const line = z.string().min(3).max(600);
const lines = (n: number) => z.array(line).max(n).default([]);
const path = z.string().min(1).max(200);
export const DeliverySpec = z.object({
  title: z.string().min(3).max(120).describe("what the delivery does, in plain words; it is the heading and the file name, so never a code such as T-1 or A39"),
  goal: line,
  why_now: line,
  scope_in: lines(8),
  scope_out: lines(8).describe("what this delivery must not do; code for it is rejected in review"),
  risks: lines(6),
  contract: z.string().max(3000).optional().describe("only when an interface changes (endpoint, command, function, file format): its exact shape"),
  rules: z.array(line).max(10).optional().describe("only for business rules this delivery adds or changes"),
  data: z.string().max(3000).optional().describe("only when stored data changes: tables, fields, keys, migration"),
  files: z.array(z.object({ path, change: line })).min(1).max(20),
  tests: z.array(z.object({ file: path, name: z.string().min(3).max(200), proves: line, fails_without: line })).min(1).max(12),
  acceptance: z.array(z.object({ step: line, command: z.string().min(1).max(300), expected: line })).max(8).default([]),
  docs_to_update: z.array(path).max(10).default([]),
  decisions: z.array(z.object({ title: z.string().min(3).max(200), decision: line, why: line, risky: z.boolean() })).max(8).default([]),
});
export type DeliverySpec = z.infer<typeof DeliverySpec>;

const RULES =
  "Write the technical spec of this delivery before any code exists. Read the repository first: list the real files to change or create, " +
  "following the structure already there. `tests`: the tests the dev writes first, each with its file path from the repo root and its exact name; " +
  "each must fail without the change, and `fails_without` says why. `acceptance`: commands a person runs to check the delivery, with the expected output. " +
  "`contract`, `rules` and `data`: only when the delivery has them; otherwise leave them out. `decisions`: each choice that was open, with why; " +
  "`risky: true` only when it changes a public interface, stored data, permissions, security, cost or an external integration, or is hard to undo: " +
  "the owner approves those before the code. Titles are plain words, never codes.";

export const SPEC_TEST = "Spec test: ";
const specCriterion = (x: DeliverySpec["tests"][number]) => `${SPEC_TEST}${x.file}::${x.name}, proving ${x.proves}`.slice(0, 1000);
const withoutSpecTests = (criteria: string[]) => criteria.filter((c) => !c.startsWith(SPEC_TEST));

// One line per field, so a model's line break cannot open a heading or end a list; contract and data are shown as written, fenced.
const tidy = (s: DeliverySpec): DeliverySpec => {
  const out = JSON.parse(JSON.stringify(s), (k, v) =>
    typeof v !== "string" ? v : k === "contract" || k === "data" ? v.replace(/```/g, "'''") : stripControl(v).replace(/\s+/g, " ").replace(/`/g, "'").trim());
  return { ...out, title: noCode(out.title) };
};

const list = (items: string[]) => items.map((i) => `- ${i}`).join("\n");
const fenced = (text: string) => `\`\`\`text\n${text.trim()}\n\`\`\``;
export const specSections = (s: DeliverySpec): string[] =>
  [
    `## Goal\n\n${s.goal}\n\n**Why now:** ${s.why_now}`,
    `## Scope\n\n**In**\n\n${list(s.scope_in) || "- (not stated)"}\n\n**Out**\n\n${list(s.scope_out) || "- (nothing excluded)"}`,
    s.risks.length && `## Risks\n\n${list(s.risks)}`,
    s.contract && `## Contract\n\n${fenced(s.contract)}`,
    s.rules?.length && `## Rules\n\n${list(s.rules)}`,
    s.data && `## Data\n\n${fenced(s.data)}`,
    `## Files to change\n\n${list(s.files.map((f) => `\`${f.path}\`: ${f.change}`))}`,
    `## Tests written first\n\n${list(s.tests.map((x) => `\`${x.file}\` › ${x.name}: ${x.proves}. It fails without the change: ${x.fails_without}`))}`,
    s.acceptance.length && `## How to check\n\n${s.acceptance.map((a, i) => `${i + 1}. ${a.step}: \`${a.command}\` → ${a.expected}`).join("\n")}`,
    s.docs_to_update.length && `## Docs to update\n\n${list(s.docs_to_update.map((d) => `\`${d}\``))}`,
    s.decisions.length &&
      `## Decisions\n\n${s.decisions.map((d) => `### ${noCode(d.title)}\n\n${d.decision}. ${d.why}${d.risky ? "\n\nRisky: the owner approved it before the code." : ""}`).join("\n\n")}`,
  ].filter((x): x is string => !!x);

const ROLE_NOTE = {
  dev: "Follow it: write its tests first, with these exact files and names, and change the files it lists. A listed file you leave untouched needs its reason in `brief`. Nothing from its scope out. " +
    "When the ticket is split into tasks, do only the part of the spec the current task covers; the last task completes it.",
  reviewer: "Check the diff against it: each listed test exists and checks what it says; each listed file changed, or `brief` says why not. Code for something in its scope out, or beyond the spec without a reason, rejects.",
  qa: "Check that each step of How to check is met by the change and its tests.",
  design: "Check the screens against its scope and decisions.",
};
export const specBlock = (t: T, role: keyof typeof ROLE_NOTE) =>
  t.delivery_spec ? [`Technical spec of this ticket. ${ROLE_NOTE[role]}\n\n${specSections(t.delivery_spec).join("\n\n")}`] : [];

export const specNode = guarded("spec", async (t) => {
  const { output, usage } = await runAgent({
    role: "spec",
    files: ["tech-lead"],
    cwd: t.worktree,
    critical: isCritical(t),
    schema: DeliverySpec,
    context: [
      RULES,
      `CEO request: ${t.request}`,
      ticketData({ ...t, criteria: withoutSpecTests(t.criteria) }),
      ...(t.delivery_spec ? [`Your previous spec of this ticket, which the owner sent back: rewrite it, following every owner instruction above.\n\n${specSections(t.delivery_spec).join("\n\n")}`] : []),
      ...riskRules(t.flags),
      ...rulesBlock(t),
    ].join("\n\n"),
  });
  const spec = tidy(output);
  const risky = spec.decisions.filter((d) => d.risky).map((d) => d.title);
  const pause = risky.length || riskRules(t.flags).length;
  return {
    delivery_spec: spec,
    criteria: [...withoutSpecTests(t.criteria), ...spec.tests.map(specCriterion)],
    status: pause ? "spec_review" : "dev",
    history: log(t, "spec", pause ? `needs the owner${risky.length ? `: ${risky.join("; ")}` : ": risk rules active"}` : `${spec.files.length} file(s), ${spec.tests.length} test(s)`, usage),
  };
});

const DIR = "docs/specs";
const WARN = "spec: ";
// The number only orders the files; the title says what the delivery is.
function nextPath(wt: string, title: string) {
  const dir = join(wt, DIR);
  const taken = lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() ? readdirSync(dir).map((f) => Number.parseInt(f, 10)).filter(Number.isFinite) : [];
  const nn = String(Math.max(0, ...taken) + 1).padStart(2, "0");
  const named = `${DIR}/${nn}-${slug(title)}.md`;
  return secretPaths([named]).length ? `${DIR}/${nn}-spec.md` : named;
}

// The dev ran before this and could commit `docs` or `docs/specs` as a link out of the worktree: every part of the path must be real.
function assertInside(wt: string, rel: string) {
  const parts = rel.split("/");
  for (let i = 1; i <= parts.length; i++) {
    const s = lstatSync(join(wt, ...parts.slice(0, i)), { throwIfNoEntry: false });
    if (s?.isSymbolicLink()) throw new Error(`${parts.slice(0, i).join("/")} is a symlink`);
    if (s && !(i < parts.length ? s.isDirectory() : s.isFile())) throw new Error(`${parts.slice(0, i).join("/")} is not a regular ${i < parts.length ? "folder" : "file"}`);
  }
}

// After the dev's verified commit and before docs and review. Never blocks: a problem becomes a docs warning.
export function specDocNode(t: T): Partial<T> {
  if (!t.delivery_spec) return {};
  const keep = t.docs_warnings.filter((w) => !w.startsWith(WARN));
  try {
    const spec_file = t.spec_file || nextPath(t.worktree, t.delivery_spec.title);
    const pages = paged(spec_file, t.delivery_spec.title, specSections(t.delivery_spec));
    for (const [p, text] of Object.entries(pages)) {
      assertInside(t.worktree, p);
      const file = join(t.worktree, p);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    sh(t.worktree, "--literal-pathspecs", "add", "--", ...Object.keys(pages));
    if (!sh(t.worktree, "diff", "--cached", "--name-only")) return { spec_file, docs_warnings: keep };
    sh(t.worktree, "-c", "user.name=spec", "-c", "user.email=spec@orchestrator.local", "commit", "-q", "-m", `docs: add the spec of ${t.delivery_spec.title}`);
    return { spec_file, docs_warnings: keep, history: log(t, "spec", `committed ${spec_file}`) };
  } catch (e) {
    sh(t.worktree, "reset", "-q", "--hard", "HEAD");
    sh(t.worktree, "clean", "-fdq", "--", DIR);
    return { docs_warnings: [...keep, `${WARN}${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`] };
  }
}
