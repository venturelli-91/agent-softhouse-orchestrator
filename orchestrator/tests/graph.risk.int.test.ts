// The risk rules of the active flags reach the roles that act on them, and nobody else.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Req } from "../src/run-agent.ts";
import { answer, defaults, FLAGS, knobs, paused, start } from "./helpers/graph-harness.ts";

const withFlags = (flags: Partial<typeof FLAGS>) => {
  const seen: Record<string, Req<unknown>> = {};
  for (const role of ["triage", "dev", "reviewer", "qa"])
    knobs.override[role] = (req) => {
      seen[role] = req;
      const out = defaults[role]!(req) as object;
      return role === "triage" ? { ...out, flags: { ...FLAGS, ...flags } } : out;
    };
  return seen;
};
const MARK = "Risk rules active for this ticket";

test("an active flag takes its rule, and only it, to the dev, the reviewer and QA", async () => {
  const seen = withFlags({ touches_shared_write: true });
  const g = await start();
  assert.equal(paused(g.r)?.type, "approval");
  assert.ok(seen.triage.context.includes("- touches_multi_step ("));
  for (const role of ["dev", "reviewer", "qa"]) {
    assert.ok(seen[role].context.includes("- touches_shared_write:"), role);
    assert.ok(!seen[role].context.includes("- touches_multi_step:"), role);
  }
  await answer(g, "abort");
});

test("without flags no role gets a rules block", async () => {
  const seen = withFlags({});
  const g = await start();
  for (const role of ["dev", "reviewer", "qa"]) assert.ok(!seen[role].context.includes(MARK), role);
  await answer(g, "abort");
});

test("touches_permissions alone brings the security reviewer", async () => {
  const seen = withFlags({ touches_permissions: true });
  const g = await start();
  assert.deepEqual(seen.reviewer.files, ["code-reviewer", "security"]);
  await answer(g, "abort");
});
