# Task 3 — Flow guardrails (Section 1), tests with fake nodes and CI

All in `orchestrator/src/guardrails.ts` (Section 1) and applied in `graph.ts`. The values
mirror `CLAUDE.md`: 5 active tickets, CEO approval for merge/deploy, nobody approves
their own delivery.

## Rules and where they are applied

| Rule | Implementation | Test |
|---|---|---|
| `MAX_REVISIONS=2` | the router sends to `ceo_approval` when `revisions >= 2` | `the cap of 2 attempts escalates to the CEO and a third never starts` |
| Review rounds | reviewer, design and QA list every blocking finding in their first pass; a later round gets the earlier `rejections`, checks those first, and rejects for something new only when the latest change caused it or a criterion has no test at all, otherwise a caveat | `a reviewer of a later round gets the earlier rejections ...` |
| Repeated failure | the dev's verification failing twice in a row with the same structural cause (no commit, forbidden path, dirt; numbers ignored) escalates at once, while a red suite keeps using its revisions; each failure's cause stays in the history | `the same verification failure twice escalates at once` |
| `MAX_ACTIVE_TICKETS=5` | `activeTickets(repo)` counts git `ticket/*` worktrees (no other database); `createWorktree` refuses the 6th | `limit of 5 active tickets` |
| Author ≠ reviewer ≠ QA | `selfApproval(author, who)`, checked before spending tokens on reviewer/qa; `author_id` comes from the commit author (identity injected in the env) | `self-approval blocked ...` |
| Evidence verified by code | `verifyEvidence`: new commit, clean worktree, no ignored executable file, allowed paths, `npm test` (or every command of a `test` list) passes. Runs at the dev, **again** at the reviewer, at the qa and before honoring the CEO's approval | `evidence declared ... rejected`, `a commit without a real passing test ...`, `a worktree with an uncommitted change ...` |
| Forbidden paths | `SECRET` (`.env*`, keys/credentials) always; `PROTECTED` (`.github/`, `orchestrator/`, `.orchestrator.json`) unless `orch adopt` took that exact `path@blob` from the CEO's working tree; `package.json`, `Makefile`, `conftest.py` and the other `RUNS_ON_HOST` files pause in `host_review` with their diff: `approve` stores `path@blob` in `host_approved` and only that content passes, so a later edit asks again. Regex with `/i` and `-z` (NTFS filesystem and exotic names) | `a diff that touches a forbidden path ...`, `a diff that touches package.json ...` |
| Skipped tests | `addedSkips`: a line the diff adds to a test file with an unconditional skip (`.skip(`, `.todo(`, `xit(`, `skip: true`, `@pytest.mark.skip`, `pytest.skip(`) fails the verification and goes back to the dev; a conditional `{ skip: <cond> }` or `skipif` passes. `parseCounts` reads passed/skipped/failed from node --test, pytest and jest (stdout and stderr) into the `tests:` evidence; `orch run` stores the base count in `test_base` and more skipped tests than that becomes a `test_alerts` warning (approval payload, report, watchdog), not a block | `a ticket that skips a test fails verification ...`, `more skipped tests than the base is a warning ...` |
| Test with the change (TDD) | `untestedLogic`: a diff that adds or changes a logic file (`.ts`, `.js`, `.py`, `.go`...; not markup, styles, docs, `*.config.*` or `.d.ts`) without touching a test file fails the verification and goes back to the dev; on an adopted ticket it escalates to the CEO, since the dev cannot add the test without changing the adopted content | `a diff that changes logic needs a test in the same diff` |
| Criteria linked to tests | the dev output carries `criteria_tests: [{criterion, test}]`, `test` being `file::test name` or `manual: <reason>`; `verifyEvidence` fails when a ticket criterion has no entry (matched verbatim, trimmed), the file is not at HEAD or the test name is not a substring of it. Earlier tasks of a split ticket are exempt, the last one covers every criterion; a ticket with no criteria checks nothing; on an adopted ticket a gap escalates to the CEO at once. `manual:` entries of the ticket's own criteria (once each) reach the CEO approval as `manual_criteria`; QA gets the map and rejects a test that does not exercise its criterion or a manual reason that does not hold. **Upgrade note:** a ticket saved before this rule has criteria and an empty map, so its next re-verification (review, QA, approval, merge) fails: finish or abort in-flight tickets before upgrading | `each acceptance criterion needs a test at HEAD ...`, `a criterion the dev links to no test ...`, `a manual criterion reaches the CEO approval ...`, `an adopted ticket with a criterion the dev cannot link ...`, `a ticket with no acceptance criteria ...` |
| Reviewer caveats to backlog | `caveats` in the review output: on an approved verdict each one is appended to `ORCH_HOME/backlog.jsonl` (`ticket`, `from`, `caveat`, `time`, `status: open`), deduplicated per ticket, reviewer and text across revisions; never blocks, a rejection goes back to the dev as comments; `orch backlog review <n>` appends a `reviewed` line (last line per item wins), and an open item blocks closing its demand | `caveats of an approving reviewer become backlog items ...`, `reviewBacklog appends a reviewed line ...`, `orch backlog lists the open caveats ...` |
| Adopted changes | `orch adopt` stashes the main checkout's uncommitted changes (refusing secrets before anything is created), applies them in a new ticket worktree and stores their tree in `adopt_tree`; an ambiguous triage still goes to the dev; the first dev pass only commits, and a committed tree different from `adopt_tree` escalates; protected and host files of the adopted content are pre-approved as `path@blob`; review, QA, docs and approval as usual. `orch run` on a dirty checkout warns and `merge: local` points at `orch adopt` | `orch adopt turns the dirty main checkout ...`, `an adopted ticket skips the planner ...`, `an adopted protected file passes ...` |
| Project docs before review | `project_docs` (repo config, read from the base commit) lists tracked `.md` files; the `docs_pre` node, between `dev` and `reviewer`, asks the docs agent for new contents and writes only exact listed paths (no symlink in the path, no secret path, 200 kB cap), then commits them as `docs:` on the ticket branch, so review, QA and the pinned sha cover them; a failure resets the tree and only adds a `pre:` docs warning; with no `project_docs` the node is a no-op | `a listed project doc is updated and committed ...`, `a path outside project_docs ...`, `a failing docs agent only adds a pre warning ...` |
| Manual tickets | `orch manual` stores a ticket outside the graph (`ORCH_HOME/manual/<id>.json`) with the command and the acceptance criteria; the human runs it and `orch evidence` checks exit code 0, the `--expect` names, non-empty regular files and JSON parse, without the content reaching any agent, output or history (JSON parse errors, which quote the input, are reduced to "not valid JSON"); each attempt is recorded as name, size and sha256, and a pass closes it | `checkEvidence verifies exit code ...`, `recordEvidence keeps a failed attempt ...`, `orch manual creates a ticket no agent runs ...` |
| Demand closing | a demand keeps its task ids and a decision log (question, owner, asked, answer, answered); `orch demand close` refuses unless every task is delivered or has an answered decision tied to it, no question is open, no `open` backlog item belongs to its tickets, the repo's tree is clean and every delivered task has evidence; task status is read from the ticket stores at close time, so it cannot drift | `closingChecklist blocks on undecided tasks ...`, `the decision log refuses ...`, `orch demand groups a code and a manual ticket ...` |
| Merge/deploy only with the CEO | `simulated_deploy` is only produced by `ceo_approval` after `interrupt()`; the node revalidates the evidence and the payload carries the active flags | `deploy only happens after CEO approval ...`, `an approval flag reaches the CEO ...` |
| Escalation to the CEO | ambiguity, node failure (error, timeout, invalid output, turns), revision cap, budget and invalid evidence become `interrupt({type:"escalation", reason})` | `ambiguous request`, `invalid node output ...`, `budget` |
| Budget | `budgetExceeded` sums `history` tokens against `TOKEN_BUDGET_TICKET` before each node (missing = error) | `an exceeded token budget interrupts the ticket` |
| Turns | the CLI's `--max-turns`; `error_max_turns` is a `NodeFailure` in `parseOutput` | `invalid output, turn limit, error and garbage ...` |
| Model/effort only from the environment | `readEnv`; a test scans `src/` for model names | `model, effort and turns ...`, `no model name in the code` |

## Decisions

- **Approval flags and route:** since every merge/deploy already goes through the CEO, the
  flags (`touches_schema`, `touches_public_api`, `touches_permissions`,
  `touches_external_integration`, `touches_cost`) do not change the path; they appear in
  the active flags so the CEO can decide with context. If there is ever an automatic
  deploy for some case, the flag starts to decide.
- **CEO's answer to an escalation:** `abort` ends it (`status=aborted`); any other text
  becomes an instruction and goes back to the dev with `revisions=0` — only if triage
  already produced criteria. An escalation before that (ambiguous/failed triage) can
  only abort; an unclear request goes through `discovery` (at most 5 problem-first questions, 2 pauses; answer with `orch approve <id> "1: … 2: …"`, bare `orch approve <id>` accepts every default) before the planner, which no longer asks questions: if it cannot close the criteria the ticket escalates and aborts.
- **CEO rejection** in a normal approval goes back to the dev with `revisions + 1`.
- **Fake executor:** `registerExecutor("fake", ...)` + `EXECUTOR=fake`. It is the same
  hook that will serve other executors in the future; there is no module mock.
- **Test state:** 23 tests, ~23 s, no network, model or credential. The fake dev makes
  real commits in a fixture repo (`scripts/fixture.ts`, also used by the tracer).

## CI

`.github/workflows/ci.yml` (root, with `working-directory: orchestrator`): Node 24,
`npm ci`, `npm run typecheck`, `npm test`, `permissions: contents: read`, no secrets,
triggered only by changes in `orchestrator/`. A pull request runs Ubuntu and `isolated`; Windows runs
only on `main` after the merge (the slowest job, it guards local runs), and `push` runs only on `main`,
so a PR commit is tested once. (It used to live inside `orchestrator/` and
GitHub did not run it; moved at publishing.)

## Security — round 4 (automatic review)

- `npm test` only runs with a clean worktree and with every changed host file (`package.json`, `Makefile`, `conftest.py`...) approved by the CEO in that exact version (`path@blob`); approving re-runs only the verification, not the dev;
  an ignored host file always blocks.
- Path matching is case-insensitive and uses `-z`/`core.quotePath=false`.
- `git diff --no-renames`: renaming/moving a forbidden file also exposes the old path.

## Live regression

Real tracer re-run after the task: `status=simulated_deploy`, 79,631 tokens, 36.0 s,
US$ 0.063 (task 2 baseline: 81,832 tokens, 40.1 s, US$ 0.071).
