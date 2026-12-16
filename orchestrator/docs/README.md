# Orchestrator (LangGraph.js) — overview

A thin orchestration layer over the software house. It lives in `orchestrator/` and
**owns the role prompts** (`orchestrator/agents/`, the single source; `.claude/agents` are pointer stubs to them) and reads the target repo's `CLAUDE.md` for its conventions (it does not read `.claude/commands`; those serve interactive Claude Code sessions). Removing `orchestrator/` means restoring the full prompts in `.claude/agents`; `/request`, `/ticket` and `/demand` read the same prompts.

Thesis: **flow control in code, not in prompts.** The agent prompt is the weakest layer;
the real barriers are code, CLI permissions, an isolated worktree and a minimal env.

## Index

| Doc | Contents |
|---|---|
| [01-executor.md](01-executor.md) | `run-agent.ts`, `guardrails.ts` (Section 2), real `claude -p` flags, measurements |
| [02-tracer-bullet-graph.md](02-tracer-bullet-graph.md) | `graph.ts`, state, nodes, edges, tracer with a real model, consumption baseline, bugs |
| [03-flow-guardrails.md](03-flow-guardrails.md) | `guardrails.ts` Section 1, escalation to the CEO, tests with fake nodes, CI, live regression |
| [04-planner.md](04-planner.md) | planner node (closes criteria after discovery) |
| [05-publish-devops-watchdog.md](05-publish-devops-watchdog.md) | push/PR by code, post-CEO devops, watchdog |
| [06-phase-3-and-final-report.md](06-phase-3-and-final-report.md) | publishing, live regression, final report |
| [07-metrics.md](07-metrics.md) | consolidated metrics for consumption, tests, code and process |
| [08-real-repo-validation.md](08-real-repo-validation.md) | runs on a real GitHub repo, ambiguous route, persistent approval, model-cost experiment |
| [09-hardening.md](09-hardening.md) | retry, verified evidence, dev shell rules, rule-based watchdog, what was left out and why, defenses and limits |
| [10-project-docs.md](10-project-docs.md) | `project_docs` (tracked repo docs) updated by the `docs_pre` node |
| [11-reference.md](11-reference.md) | all commands, env vars, per-repo config keys |
| [12-operations.md](12-operations.md) | deploy, watch, probe, load |
| [13-blockers.md](13-blockers.md) | blockers found in one real session: evidence, cause, what was done |
| [14-graph.md](14-graph.md) | current graph, generated from `src/graph.ts` |
| [15-deepseek.md](15-deepseek.md) | optional DeepSeek routing for read-only roles: variables, limits, how to turn it on and off |
| [16-webcheck.md](16-webcheck.md) | design review and `webcheck`: browser checks, production build, HTTP checks, server log |
| [17-autonomous.md](17-autonomous.md) | `orch auto`: an issue becomes merged PRs unattended; policy, security, trade-offs |
| [18-autonomous-setup.md](18-autonomous-setup.md) | inbox repository, the two tokens, settings per app |
| [19-autonomous-operations.md](19-autonomous-operations.md) | asking, answering, state, problems |
| [20-risk-evals.md](20-risk-evals.md) | planted defects for the review eval, results before and after each prompt change |
| [21-study-notes.md](21-study-notes.md) | `lessons/*.txt`: study notes on the critical techniques of each delivery |
| [22-discovery-evals.md](22-discovery-evals.md) | does the plan match what the owner meant? method, judge and results |
| [23-delivery-specs.md](23-delivery-specs.md) | `docs/specs/*.md`: the technical spec of each ticket, written before the code |

## Decisions and findings (task 1)

- **Runtime dependencies:** `@langchain/langgraph` 1.6.0, `@langchain/core` 1.3.2
  (*required* peer of langgraph; not the `langchain` package) and `zod` 4. Dev:
  `typescript`, `@types/node`. No vitest/tsx: the tests use `node:test` and Node 24 runs
  `.ts`. LangGraph tree: `@langchain/langgraph-checkpoint`, `-sdk`, `protocol`,
  `standard-schema`.
- **Checkpointer:** `MemorySaver` in Phase 1 (CEO approval answered in the same
  process). Since Phase 4, `FileSaver` (`src/file-saver.ts`) persists it to a JSON file
  so approval can come from a later process; the official SQLite one pulls in
  `better-sqlite3` (a native module) and was not needed.
- **Ticket repository:** there is none (`playbooks/` only has `.gitkeep`, no GitHub
  issues configured here). The ticket state is the graph's own.
- **Git:** the folder was not a repo. `git init` was run, with `origin` pointing to
  GitHub (no push). The global `~/.config/git/ignore` excludes `.claude/`; the repo's
  `.gitignore` negates that (`!.claude/`) without touching the global config.
- **CEO** = the human user (see `CLAUDE.md`). The `ceo_approval` node is the pause where
  the graph waits for their decision.
- **Commits:** atomic, in English, no ticket prefix (there is no ticket), in the style
  `feat(orchestrator): ...`.
