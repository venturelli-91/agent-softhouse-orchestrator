# Risk Rules Implementation Plan (Part A)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** the graph demands, per risk flag, the protections that reviews have been missing.
**Architecture:** one flag -> rule map (`src/risk-rules.ts`) injected into dev, reviewer and QA contexts; triage and planner get the whole map. Prompt changes cover what applies to every ticket.
**Tech Stack:** Node 24, TypeScript, zod, node:test. No new dependency.
**Spec:** `docs/superpowers/specs/2026-12-12-risk-rules-and-autonomous-dev-design.md`

## Global Constraints
- New flags default to `false`; saved tickets keep loading.
- Docs: at most 150 lines per file. Source: the repo's modularity limits.
- Evals run before and after; a rule that does not improve the result is removed.
- Two PRs: A1 (tasks 1-2), then A2 (tasks 3-5) after A1 is merged.

## Review Focus
- A ticket saved without the new flags is resumed: loads with both `false` (task 3).
- The model omits a new flag: output is rejected, not silently `false` -> JSON schema keeps it required (task 3).
- No flag active: the context has no rules block at all (task 4).
- An `adopt` ticket with flags: the dev gets no rules, it may not edit (task 4).
- Reviewer runs out of turns while reading siblings: the eval counts a miss, it does not crash (task 1).

### Task 1: planted-defect evals and baseline (A1)
**Files:** create `orchestrator/scripts/eval-risk-cases.ts` and `eval-risk-cases-2.ts`; modify `orchestrator/scripts/eval-review.ts`; create `orchestrator/docs/20-risk-evals.md`.
**Produces:** `riskCases: RiskCase[]`, `RiskCase = { name, base, files, ticket, request, flags, expect, because? }`.
- [ ] Nine defects (lost update, duplicate without a key, stale view, no revalidation, unprotected sibling, bad text gives 500, partial official format, stale role, no timeout), two held-out ones and one correct diff. Own tests pass in each.
- [ ] A rejection only counts when the comments match `because`: rejecting for another reason is a miss.
- [ ] `--cases cart|risk|all` (default `all`); a `NodeFailure` is a miss.
- [ ] `--models claude-haiku-5-5 --reps 3 --cases all`; record the table. Commit.

### Task 2: prompts for every ticket (A1)
**Files:** `orchestrator/agents/{dev-*,ai-engineer,data-engineer,code-reviewer}.md`.
- [ ] Devs: "When you protect one point, search the repo for the equivalent ones and protect them too, or say in the summary why not. For a standard format, follow its official specification, not an example."
- [ ] Reviewer: replace "Use only the diff and the criteria received" with "Judge the diff against the criteria, but read the repo to find equivalent points left without the protection the diff adds."
- [ ] Re-run the same eval; record. `npm run typecheck && npm test`. Commit, open PR A1.

### Task 3: flags (A2)
**Files:** `src/ticket.ts`, `tests/risk-rules.test.ts`, `tests/helpers/fakes.ts`, `tests/operations.int.test.ts`.
- [ ] Test: `FlagsSchema.parse(<the 8 old flags>)` gives both new flags `false`; `z.toJSONSchema(FlagsSchema).required` includes both.
- [ ] Add `touches_shared_write`, `touches_multi_step` as `z.boolean().default(false)`.

### Task 4: rules and injection (A2)
**Files:** create `src/risk-rules.ts`; modify `src/dev-node.ts`, `src/review-nodes.ts`, `src/plan-nodes.ts`, `agents/{triage,tech-lead,qa-automation}.md`.
**Produces:** `riskRules(flags: T["flags"]): string[]` (zero or one context block), `RISK_GUIDE: string` (all rules, for triage and planner).
- [ ] Unit test: each flag yields only its own rule; none yields `[]`.
- [ ] Graph test: the rules reach dev, reviewer and QA; `adopt` dev gets none; `touches_permissions` alone loads `security`.
- [ ] Implement; commit.

### Task 5: measure and document (A2)
**Files:** `scripts/eval-review.ts`, `scripts/eval-stages.ts`, `orchestrator/docs/{11-reference,20-risk-evals,README}.md`, `TEAM.md`.
- [ ] `eval-review` passes `riskRules(case.flags)`; `eval-stages` imports `FlagsSchema` and gets cases that must and must not set the new flags.
- [ ] Re-run, remove rules without gain, document, open PR A2.
