// Pure fakes shared by the graph tests and the CLI end-to-end test: canned outputs per role and the dev's commit. No test hooks.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "../../scripts/fixture.ts";
import type { Req } from "../../src/run-agent.ts";

export type Behavior = Partial<Record<string, (req: Req<unknown>) => unknown>>;

export const BRIEF = { why: "the goal of the ticket", how: "small focused change", where: "only the touched module" };

export const CRITERIA_TESTS = [{ criterion: "button says Submit order", test: "test/checkout.test.js::checkout button" }];
// The fake dev answers every owner instruction in its context with a manual check, so flow tests keep testing the flow.
export const withOwnerLinks = (req: Req<unknown>, links = CRITERIA_TESTS) => [
  ...links,
  ...[...req.context.matchAll(/^- (Owner instruction: .*)$/gm)].map((m) => ({ criterion: m[1], test: "manual: checked by hand in the fake" })),
];

export const FLAGS = { touches_security: false, touches_performance: false, touches_ai: false, touches_schema: false, touches_public_api: false,
  touches_permissions: false, touches_external_integration: false, touches_cost: false,
  touches_shared_write: false, touches_multi_step: false };

export const commit = (cwd: string, author: string, file = "checkout.html", content = "<button>Submit order</button>\n") => {
  writeFileSync(join(cwd, file), content);
  git(cwd, "add", "-A");
  git(cwd, "-c", `user.name=${author}`, "commit", "-q", "--allow-empty", "-m", "dev");
};

export const defaults: Behavior = {
  triage: () => ({ title: "t", priority: "P2", specialty: "frontend", clear: true, flags: FLAGS, criteria: ["button says Submit order"], summary: "ok" }),
  discovery: () => ({ problem: "the problem", assumptions: [], questions: [], ready: true, briefing: {} }),
  planner: (req) => defaults.triage!(req),
  dev: (req) => (commit(req.cwd, "agent-dev"), { summary: "ok", brief: BRIEF, criteria_tests: withOwnerLinks(req) }),
  reviewer: () => ({ verdict: "approved", comments: "", summary: "ok" }),
  design: () => ({ verdict: "approved", comments: "", summary: "ok" }),
  qa: () => ({ verdict: "approved", comments: "", summary: "ok" }),
  docs: () => ({ files: [], notes: "" }),
  lessons: () => ({ lessons: [] }),
};
