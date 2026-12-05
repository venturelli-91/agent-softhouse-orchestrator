# Hardening after the model evals

What the evals in `08-real-repo-validation.md` turned into, and what was left out on purpose.

## Added

- **Retry on a busy API.** `withRetry` (`run-agent.ts`) retries a `TransientFailure` (API
  error, overloaded, rate limited) after the waits in `RETRY_DELAYS_MS` (default
  `5000,20000`; empty disables). A usage limit, a turn limit and invalid output are never
  retried. Before this, one busy-API reply escalated the ticket to the CEO.
- **Verified evidence for reviewer and QA** (`evidenceNote`): the code, not the agent,
  checked commit, diff and `npm test`; the QA is told so and not to reject only because it
  cannot run tests itself.
- **Shell rules for the dev** (`DEV_RULES`): one simple command per call. Compound commands
  are denied by the `dontAsk` allowlist and the dev used to give up without committing.
- **Refactor rule** (`DEV_RULES` and `agents/code-reviewer.md`): a refactor keeps behavior. The dev pins it with a
  test first, never edits an existing assertion and commits a behavior change apart; the reviewer rejects an edited
  assertion the request did not ask for. Prompt text only: no gate in code, since telling a refactor apart needs triage.
- **Rule-based watchdog** (`alerts` in `watchdog.ts`, `npm run watchdog -- --db state.json`):
  flags tickets stalled (24 h, P0 1 h), in a review loop, at 80% of the token budget, or
  escalated. No model, no tokens.
- **Model choice per stage** is data now: `npm run eval:review|eval:stages|eval:dev`.

## Daily use on real repos

- **Test command per repo** (`src/repo-config.ts`): `.orchestrator.json` `test` replaces the hard-coded `npm test` in the evidence check and in the dev's allowlist. Only a plain command is accepted (no `;`, `&&`, pipes, quotes, expansions). Files that run code on the host (`package.json`, `conftest.py`, `pyproject.toml`, `Makefile`...) still send the ticket to the CEO instead of running.
- **Merge after approval** (`merge_pr` node, `merge: auto` only): squash-merge of the commit that was published and approved (`approved_sha`, set by `publish`; a different HEAD voids the approval and the ticket is re-reviewed). CI must show at least one passing check, none failing or pending, and the same set of checks on two consecutive polls; no checks at all means no automatic merge. `gh` runs outside the local repo, so it does not touch your checkout. Validated for real on the sandbox repo (PR #6 merged after CI, branch deleted). Two earlier problems found there: `gh pr merge` merged but failed on local branch cleanup (reported as a failure), and the 5-active-tickets limit was hit by worktrees left over from old tickets.
- **Not done yet:** global `orch` command (run/status/approve/reject/clean/init from any repo), daily token cap, cleanup of finished worktrees.

## Left out on purpose

| Item | Why |
|---|---|
| QA with a shell or browser | With the evidence note the static QA is 15/15 on Sonnet and Opus; a shell widens the attack surface for no measured gain. Revisit for UI tickets. |
| Container for `npm test` | Needs Docker and a base image per repo; the worktree has no secrets and a minimal env. Revisit before running untrusted repos. |
| Knowledge manager as a node | Costs tokens on every ticket; the learnings that mattered here came from the evals and live in these docs. |
| Real deploy or merge | Stays with the CEO; the devops node only describes status and rollback. |
| Fable on any stage | Billed in dollars and no stage showed a failure a stronger model would fix. |

## Still open

Dev on a real multi-file feature with several revisions (the dev evals saturate at 100%);
quality of planner criteria.

## End-to-end check with everything above

T-301 (`lastItem` helper with tests, clone of the sandbox, `PUBLISHER=none`, Haiku on
reviewer/qa/devops, default model elsewhere): 0 revisions, 93,741 tokens, 47 s, US$ 0.113
reported. Same shape as T-104 (156,679 tokens, 2 revisions) before the changes; one sample,
not a benchmark. Node tokens: triage 5.3k, dev 71.4k, reviewer 5.9k, qa 6.1k, devops 5.1k.

## Defenses and limits (summary)

- **Defenses:** worktree per ticket, minimal env, per-role permissions, evidence (commit, `npm test`, diff) checked in code, author != reviewer != QA, max 2 dev attempts and 5 tickets, token budget, merge/deploy only with the CEO.
- **Limits:** a `Bash` allowlist is weak (the real barrier is a worktree without secrets); the checkpointer is a JSON file; the built-in deploy target is simulated and the command target (real deploy + HTTP probe) is not yet proven against a live service; QA reads the diff and does not run the tests (the graph does and hands it the verified evidence); validated on a handful of tickets in a throwaway repo; individual and local use, not a service for third parties.
