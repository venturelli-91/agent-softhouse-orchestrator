# Agent Softhouse Orchestrator — An AI Software House Controlled by a LangGraph State Machine

> **Flow control in code, not in prompts.**
> A TypeScript orchestrator where a [LangGraph.js](https://langchain-ai.github.io/langgraphjs/) graph runs a team of AI agents (triage, discovery, planner, dev, reviewer, design, QA, docs) and code-only nodes (webcheck, load, publish, deploy, verify_deploy) with guardrails that the model cannot talk its way around.

**Repository:** Agent Softhouse Orchestrator (URL pending the repo rename)
**Role:** Solo author (design, implementation, security hardening, evaluation)
**Timeline:** Oct 31 – Dec 17, 2026 · 599 commits · 97 merged PRs (measured on 2026-12-17; the Nov 17 audit is in [VERIFIED.md](VERIFIED.md))
**Stack:** TypeScript, Node 24, LangGraph.js, zod, Claude Code CLI (`claude -p`), GitHub CLI, GitHub Actions
**License:** MIT


## 1. TL;DR

The project started as a "framework" of 20 role prompts (`.claude/agents/`) and a rulebook (`CLAUDE.md`) for running an AI-powered software house with Claude Code. The rules lived in prose: *"no agent approves its own delivery"*, *"never deploy without CEO approval"*, *"at most 5 active tickets"*.

Prose is a weak enforcement layer. A model can forget, misread, or be persuaded to skip a rule.

So I built an **orchestrator** that turns those rules into a **graph**. Each role is a node, each rule is an edge or a code check, and the human (the "CEO") is a first-class `interrupt()` in the graph. The agents do the thinking; the code decides what is allowed to happen next.

Result: a CLI (`orch`) that takes a plain-English request, drives it through triage → (planning) → dev → review → QA → publish (draft PR) → CEO approval → merge/deploy, and then watches the deployed product, opening P0 hotfix tickets and rollback proposals when it fails.

Since December it also runs **unattended** (`orch auto`): an idea written as a GitHub issue gets questions, a PRD and a backlog; after the owner's `ok` it creates the repository and takes every delivery through the same graph to the merge. It runs on GitHub Actions, on GitHub's machines or on the owner's own PC, and agent-written code runs as a separate OS user that a script proves cannot reach any token before every run.

*Counts in this table are as of 2026-12-17.*

| Metric | Value |
|---|---|
| Source (`orchestrator/src`) | ~6,000 lines of TypeScript in 66 files |
| Automated tests | 589 defined (237 unit, 352 integration; 11 integration tests skip on Windows; `node:test`, no network, no model, no credentials) |
| Runtime dependencies | 3 (`@langchain/langgraph`, `@langchain/core`, `zod`) |
| Graph nodes | 15 (triage, discovery, planner, dev, reviewer, design, qa, webcheck, load, publish, ceo_approval, merge_pr, deploy, verify_deploy, docs_pre) |
| Agent prompts | 23 in `orchestrator/agents/` |
| Cost per ticket | one sample: US$0.2308 for a trivial ticket (86 s, 0 revisions), as of 2026-11-08, evidence in `docs/evidence/cost-1/`; a typical cost is to be measured |


## Documentation index

| # | File | Contents |
|---|---|---|
| 1 | [01-problem-and-thesis.md](01-problem-and-thesis.md) | The problem and the design thesis |
| 2 | [02-system-overview.md](02-system-overview.md) | Graph, components, how a ticket flows |
| 3 | [03-architecture.md](03-architecture.md) | Executor, state, persistence, per-repo config |
| 4 | [04-guardrails-and-security.md](04-guardrails-and-security.md) | Enforced rules and the security model |
| 5 | [05-operations-and-cost.md](05-operations-and-cost.md) | Post-production loop, staging promotion, cost controls |
| 6 | [06-evaluation-and-testing.md](06-evaluation-and-testing.md) | Model evals, tests, build timeline |
| 7 | [07-lessons-and-limits.md](07-lessons-and-limits.md) | Bugs, decisions, honest limitations |
| 8 | [08-demonstrates-and-running.md](08-demonstrates-and-running.md) | Skills shown and how to run it |

*Repository: Agent Softhouse Orchestrator (URL pending the repo rename)*
