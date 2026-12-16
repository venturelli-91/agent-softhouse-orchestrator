// Delivery spec: written before the dev from the code as it stands, given to dev, reviewer and QA, committed as docs/specs/<NN>-<title>.md.
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { git } from "../scripts/fixture.ts";
import type { Req } from "../src/run-agent.ts";
import { SPEC_TEST } from "../src/spec-node.ts";
import { answer, BRIEF, commit, CRITERIA_TESTS, defaults, FLAGS, knobs, paused, start } from "./helpers/graph-harness.ts";

const TEST = { file: "test/checkout.test.js", name: "checkout button", proves: "the button reads Submit order", fails_without: "the button still reads Buy" };
const spec = (over: object = {}) => ({
  title: "T-7: Rename the checkout\nbutton",
  goal: "The button says what happens when it is pressed",
  why_now: "Owners confuse the current label",
  scope_in: ["checkout button label"],
  scope_out: ["the cart page"],
  risks: [],
  files: [{ path: "checkout.html", change: "new label" }],
  tests: [TEST],
  acceptance: [{ step: "open the page", command: "node test/checkout.test.js", expected: "1 passing" }],
  docs_to_update: [],
  decisions: [{ title: "Keep the button where it is", decision: "same place", why: "users know it", risky: false }],
  ...over,
});
const wt = (r: unknown) => (r as { worktree: string }).worktree;
const linkAll = (req: Req<unknown>) =>
  [...req.context.matchAll(/^- ((?:Owner instruction|Spec test): .*)$/gm)].map((m) => ({ criterion: m[1], test: m[1].startsWith(SPEC_TEST) ? `${TEST.file}::${TEST.name}` : "manual: by hand" }));
const seen: Record<string, string[]> = {};
const watch = () => {
  for (const k of Object.keys(seen)) delete seen[k];
  for (const role of ["spec", "dev", "reviewer", "qa"]) {
    const base = knobs.override[role] ?? defaults[role];
    knobs.override[role] = (req) => ((seen[role] ??= []).push(req.context), base!(req));
  }
};

test("without the setting no spec is written and no model is called for it", async () => {
  const g = await start();
  assert.equal(paused(g.r)?.type, "approval");
  assert.ok(!knobs.calls.includes("spec"));
});

test("the spec runs before the dev, reaches dev, reviewer and QA, turns its tests into criteria and is committed after the dev's commit", async () => {
  knobs.override.spec = () => spec();
  knobs.override.dev = (req) => (commit(req.cwd, "agent-dev"), { summary: "ok", brief: BRIEF, criteria_tests: [...CRITERIA_TESTS, ...linkAll(req)] });
  watch();
  const g = await start("T-1", undefined, { specs: true });
  assert.equal(paused(g.r)?.type, "approval");
  assert.deepEqual(knobs.calls.slice(0, 3), ["triage", "spec", "dev"]);
  for (const role of ["dev", "reviewer", "qa"]) assert.match(seen[role][0], /`checkout\.html`: new label/, role);
  assert.match(seen.dev[0], /^- Spec test: test\/checkout\.test\.js::checkout button/m);
  const file = "docs/specs/01-rename-the-checkout-button.md";
  assert.deepEqual(readdirSync(join(wt(g.r), "docs/specs")), ["01-rename-the-checkout-button.md"]);
  const doc = readFileSync(join(wt(g.r), file), "utf8");
  assert.match(doc, /^# Rename the checkout button\n/);
  for (const part of ["## Files to change", "## Tests written first", "fails without the change: the button still reads Buy", "`node test/checkout.test.js`", "## Decisions"])
    assert.ok(doc.includes(part), part);
  assert.ok(doc.trimEnd().split("\n").length <= 150);
  assert.equal(git(wt(g.r), "log", "-1", "--format=%s", "--", file), "docs: add the spec of Rename the checkout button");
  assert.equal(git(wt(g.r), "log", "-2", "--format=%an").split("\n")[1], "agent-dev");
  await answer(g, "abort");
});

test("a dev that leaves a spec test out goes back to work before any review", async () => {
  knobs.override.spec = () => spec();
  knobs.override.dev = (req) => (commit(req.cwd, "agent-dev"), { summary: "ok", brief: BRIEF, criteria_tests: CRITERIA_TESTS });
  const g = await start("T-1", undefined, { specs: true });
  assert.ok(knobs.calls.filter((c) => c === "dev").length >= 2);
  assert.ok(!knobs.calls.includes("reviewer"));
  await answer(g, "abort");
});

test("a risky decision pauses for the owner; a comment rewrites the spec with it, ok goes on to the dev", async () => {
  let n = 0;
  knobs.override.spec = () => spec(n++ ? {} : { decisions: [{ title: "Drop the old orders table", decision: "drop it", why: "unused", risky: true }] });
  knobs.override.dev = (req) => (commit(req.cwd, "agent-dev"), { summary: "ok", brief: BRIEF, criteria_tests: [...CRITERIA_TESTS, ...linkAll(req)] });
  watch();
  const g = await start("T-1", undefined, { specs: true });
  const p = paused(g.r) as { type: string; decisions: { title: string }[] };
  assert.equal(p.type, "spec");
  assert.equal(p.decisions[0].title, "Drop the old orders table");
  assert.ok(!knobs.calls.includes("dev"));
  const again = await answer(g, "keep the table");
  assert.match(seen.spec[1], /Owner instruction: keep the table/);
  assert.match(seen.spec[1], /Drop the old orders table/);
  const criteria = (again as { criteria: string[] }).criteria;
  assert.equal(criteria.filter((c) => c.startsWith(SPEC_TEST)).length, 1);
  assert.equal(paused(again)?.type, "approval");
});

test("an active risk rule pauses too, and ok sends the spec to the dev", async () => {
  knobs.override.spec = () => spec();
  knobs.override.triage = (req) => ({ ...(defaults.triage!(req) as object), flags: { ...FLAGS, touches_shared_write: true } });
  knobs.override.dev = (req) => (commit(req.cwd, "agent-dev"), { summary: "ok", brief: BRIEF, criteria_tests: [...CRITERIA_TESTS, ...linkAll(req)] });
  const g = await start("T-1", undefined, { specs: true });
  assert.equal(paused(g.r)?.type, "spec");
  assert.deepEqual((paused(g.r) as { active_flags: string[] }).active_flags, ["touches_shared_write"]);
  assert.equal(paused(await answer(g, "ok"))?.type, "approval");
});

test("adopted changes skip the spec", async () => {
  knobs.override.spec = () => spec();
  const g = await start("T-1", undefined, { specs: true, adopt_tree: "4b825dc642cb6eb9a060e54bf8d69288fbee4904" });
  assert.ok(!knobs.calls.includes("spec"));
  await answer(g, "abort");
});

test("a docs/specs the dev made a symlink is refused and nothing is written outside the worktree", async (t) => {
  const outside = mkdtempSync(join(tmpdir(), "outside-"));
  knobs.override.spec = () => spec();
  knobs.override.dev = (req) => {
    try {
      mkdirSync(join(req.cwd, "docs"), { recursive: true });
      symlinkSync(outside, join(req.cwd, "docs", "specs"), "junction");
    } catch {}
    commit(req.cwd, "agent-dev");
    return { summary: "ok", brief: BRIEF, criteria_tests: [...CRITERIA_TESTS, ...linkAll(req)] };
  };
  const g = await start("T-1", undefined, { specs: true });
  if (!lstatSync(join(wt(g.r), "docs", "specs"), { throwIfNoEntry: false })?.isSymbolicLink()) return t.skip("cannot create symlinks here");
  assert.deepEqual(readdirSync(outside), []);
  assert.ok((g.r as { docs_warnings: string[] }).docs_warnings.some((w) => /^spec: .*symlink/.test(w)));
  assert.ok(!existsSync(join(outside, "01-rename-the-checkout-button.md")));
  await answer(g, "abort");
});
