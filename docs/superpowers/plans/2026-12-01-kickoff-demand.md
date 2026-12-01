# Kickoff phase in `/demand` (ticket A) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/demand` turns an idea into architecture blocks, ADRs, reference implementations and an ordered backlog of ready `orch run` requests (walking skeleton first on an empty repo), and `orch` can carry the whole `DOCUMENTATION.md` set in `project_docs`.

**Architecture:** Prompt change in the interactive command only (`.claude/commands/demand.md`); the headless `tech-lead` prompt is shared with the graph planner (`src/plan-nodes.ts:planner`, "deliver only the first") and stays untouched. One config limit in code (`project_docs` 10 → 30).

**Tech Stack:** Node 24 `node:test`, zod 4, Markdown prompts.

**Spec:** `docs/superpowers/specs/2026-12-01-idea-to-deploy-design.md` (sections 4, 6, 7)

## Global Constraints

- Starts only after PR #65 (`docs/mandatory-project-docs`) is merged; branch `feat/kickoff-demand` from the updated `main`.
- Use `DOCUMENTATION.md` paths: `docs/architecture/`, `docs/decisions/`, `docs/code-standards.md`, `docs/backlog.md`, `docs/specs/`. No `PATTERNS.md`.
- Every `.md` touched stays at most 150 lines.
- Commits: Conventional Commits in Portuguese with scope (repo log style), ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Never merge: PR waits for green CI and the CEO's explicit ok.
- Do not edit `orchestrator/agents/tech-lead.md` (graph planner shares it).

## Review Focus

- Existing repo with no tests or no clear patterns: kickoff must say "none found" in reference implementations, not invent paths. Pinned by the Task 2 dry run on an existing repo (check every listed path exists).
- Greenfield idea that needs paid infra or credentials: the backlog must stop on a CEO decision (`orch demand ask`), not assume a provider. Pinned by the Task 2 greenfield dry run checklist.
- 31 `project_docs` paths: rejected with a `project_docs` error, not truncated. Pinned in Task 1 test.
- Backlog line that is not runnable as is (vague, no criteria): each line must carry criteria. Pinned in Task 2 checklist.
- CEO rejects the architecture: the command stops before writing the backlog. Pinned in Task 2 prompt text and checklist.

---

### Task 1: `project_docs` holds the full docs map (cap 30)

**Files:**
- Modify: `orchestrator/src/repo-config.ts:142` (`.max(10)` → `.max(30)`)
- Modify: `orchestrator/docs/11-reference.md:64` ("up to 10" → "up to 30")
- Modify: `DOCUMENTATION.md` section "With the `orch` CLI": add "up to 30 paths".
- Test: `orchestrator/tests/repo-config.int.test.ts` (next to `project_docs accepts relative .md paths only`, line 270)

**Interfaces:**
- Produces: `RepoConfig.project_docs: string[]` accepting 0..30 entries (unchanged type).

- [ ] **Step 1: Write the failing test**

```ts
test("project_docs takes up to 30 paths, the whole DOCUMENTATION.md map", () => {
  const paths = (n: number) => Array.from({ length: n }, (_, i) => `docs/t${i}.md`);
  const ok = repo(JSON.stringify({ project_docs: paths(30) }));
  assert.equal(loadRepoConfig(ok.d, ok.base).project_docs.length, 30);
  const over = repo(JSON.stringify({ project_docs: paths(31) }));
  assert.throws(() => loadRepoConfig(over.d, over.base), /project_docs/);
  [ok.d, over.d].forEach((d) => rmSync(d, { recursive: true, force: true }));
});
```

- [ ] **Step 2: Run it, expect FAIL** (30 paths rejected)

Run: `cd orchestrator && node --test --test-name-pattern="up to 30 paths" tests/repo-config.int.test.ts`

- [ ] **Step 3: Change `.max(10)` to `.max(30)`**; update the comment above it to say the cap covers the `DOCUMENTATION.md` map.

- [ ] **Step 4: Run it, expect PASS**, then the whole suite: `cd orchestrator && npm test` → `fail 0`.

- [ ] **Step 5: Update the two docs lines, then commit**

```bash
git add orchestrator/src/repo-config.ts orchestrator/tests/repo-config.int.test.ts orchestrator/docs/11-reference.md DOCUMENTATION.md
git commit -m "feat(config): aceitar até 30 project_docs para o mapa do DOCUMENTATION.md"
```

### Task 2: kickoff in `/demand`

**Files:**
- Modify: `.claude/commands/demand.md` (PR #65 version; keep its step 4 and closing list)

**Interfaces:**
- Consumes: `project_docs` cap 30 (Task 1), cited in the closing instructions.
- Produces: the command text other flows rely on: `docs/backlog.md` lines are ready `orch run` requests.

Content to add (write it as prompt text, in the file's tone; each bullet is one decision):

- [ ] **Step 1: Add step 0 "Detect the case"** before `demand-analyst`: no product code (only `orchestrator/`, docs, config) → greenfield; otherwise existing. Pass the case to every later step.

- [ ] **Step 2: Extend step 3 (`tech-lead`) with the kickoff deliverables**
  - Blocks in `docs/architecture/`: what moves together (one reason to change per block), who depends on whom and through which interface (depend on interfaces, not concrete blocks), one Mermaid diagram. Existing repo: describe what is there, not what it should be.
  - `docs/code-standards.md`, section "Reference implementations": per pattern (endpoint, component, test, migration, job...) one real file path the dev copies from. Every path must exist; if none, write "none found". Greenfield: filled by the skeleton ticket.
  - One ADR per structural choice in `docs/decisions/` (stack, hosting, database, auth): context, decision, consequences.
  - Greenfield: runtime/deploy shape in `docs/architecture/`: where it runs, deploy command, health URL, env var names only (never values). Paid provider or credentials → pending CEO decision, not an assumption.

- [ ] **Step 3: Add CEO gate 1** right after step 3's architecture and ADRs: present them and stop until the CEO approves; on rejection, redo step 3, never write the backlog.

- [ ] **Step 4: Backlog** in `docs/backlog.md` (after gate 1): ordered list, each line one ready `orch run "<request>"` with acceptance criteria and the block it touches; at most 8 small tasks per request (the graph's `split` limit). Greenfield line 1 is the walking skeleton: scaffold, one passing test, a health endpoint, the deploy config and the prodsim config to fill in, and the target `CLAUDE.md` line pointing to `docs/architecture/` and `docs/code-standards.md`. Then CEO gate 2: approve the backlog.

- [ ] **Step 5: Closing instructions** (append to the existing "present to the CEO" list): the `project_docs` list for `.orchestrator.json` (every docs-map file, up to 30); the commands to execute: `orch demand new "<idea>"`, then `orch run --demand <id> "<line>"` per backlog line, in order, one at a time; for greenfield, `git init`, first commit, `orch setup <repo>` and commit `orchestrator/` + `.orchestrator.json` before line 1. Keep "Do not implement anything at this stage".

- [ ] **Step 6: Check length** `wc -l .claude/commands/demand.md` → at most 150.

- [ ] **Step 7: Dry run, greenfield** (evidence for the PR; delegate the judgment to `evals-engineer`, principle 3). In an empty scratch repo run `/demand "a page where a small team logs daily standup notes"`. Pass when: gate 1 stopped before the backlog; ADR files exist in `docs/decisions/`; backlog line 1 is the skeleton; every line has criteria; no provider was assumed without a pending decision.

- [ ] **Step 8: Dry run, existing repo** on a copy of a real repo with code (e.g. the Oxbridge challenge clone). Pass when: blocks match real folders; every reference implementation path exists (`test -f` each); no backlog line exceeds 8 tasks.

- [ ] **Step 9: Commit**, record the dry-run findings in the PR body (and any AI mistake in the PR per `DOCUMENTATION.md` rule 7)

```bash
git add .claude/commands/demand.md
git commit -m "feat(demand): fase de kickoff com blocos, ADRs, referências e backlog executável"
```

### Task 3: PR

- [ ] **Step 1:** `git push -u origin feat/kickoff-demand`; `gh pr create` with: what changed, both dry-run results, the 150-line check, `npm test` tally. End the body with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
- [ ] **Step 2:** `code-reviewer` (with `ponytail:ponytail-review`), then `qa-automation`; fix in one batch.
- [ ] **Step 3:** `gh pr checks` all pass, then ask the CEO for the merge.

Ticket B (`prodsim` + `prod-tester`) gets its own plan after this PR merges.
