# Agent Softhouse Orchestrator

A TypeScript CLI where a [LangGraph.js](https://langchain-ai.github.io/langgraphjs/) state machine drives a team of AI agents (triage, planner, dev, reviewer, QA)
from a plain-English request to a draft PR, then to merge and deploy after a human approves.
In autonomous mode (`orch auto`) a GitHub issue with an idea becomes a planned, built and merged project, unattended after the owner's ok.

- The flow is a graph in code. The model cannot skip a step by being persuaded.
- Limits (revision cap, no self-approval, evidence checks, an optional token budget) are code checks, not prompt advice.
- Nothing merges or deploys without an explicit human decision on verified evidence; in autonomous mode the owner's ok on the plan is that decision, and anything risky still waits for them.
- Code written by agents runs as a separate OS user that cannot reach any token, proved by a script before every run.

## The ticket graph

Derived from [`orchestrator/src/graph.ts`](orchestrator/src/graph.ts).
Left out for readability: the `docs_pre` node (project docs), the gate's retry and rediscover routes
(back to the failed node or to `discovery`) and its abort route to the end.
Any agent failure, timeout, exceeded budget or the revision cap sends the ticket to the human gate instead of crashing.
`secrets` is code (zero tokens), after `docs_pre` so the docs commit is covered: `gitleaks` over the ticket's commits with the base commit's config; a finding, or a dev-added `.gitleaksignore` or `.gitleaks.toml` (`gitleaks:allow` comments are ignored), goes back to the dev as `file:line (rule)`, never the value. Without `gitleaks` on PATH it is skipped with a docs warning.

```mermaid
flowchart TD
    S([request]) --> triage
    triage -->|clear| dev
    triage -->|ambiguous| discovery
    discovery --> planner
    planner --> dev
    dev --> secrets
    secrets --> reviewer
    reviewer -->|routed| design
    reviewer --> qa
    design --> qa
    qa --> webcheck
    webcheck --> load
    load --> publish["publish (draft PR)"]
    publish --> gate{{"CEO approval (human)"}}
    reviewer -.->|failure / budget| gate
    qa -.->|failure / budget| gate
    gate -->|rejected, up to 2 attempts| dev
    gate -->|approved| merge_pr
    merge_pr --> deploy
    deploy --> verify_deploy
    verify_deploy --> E([done])
    merge_pr -.->|merge failed| gate
```

## What a run looks like

One trivial ticket (rename a button label) on a throwaway repo, trimmed from [`docs/evidence/cost-1/run.log`](docs/evidence/cost-1/run.log).
It cost US$0.231 (the rounded TOTAL printed in the log; the exact sum in `metrics.jsonl` is 0.2308) and took 86 s of model time. It is one sample, not an average, and the token counts include cached context.
The run stops at the approval request (JSON, cut); `orch approve COST-1` then prints the second `TOTAL` line and the final `simulated_deploy`.

```text
docs       tokens=17154 (ctx 15704, output 1450) turns=5 13.8s US$0.037
triage     tokens=9945 (ctx 9337, output 608) turns=4 7.6s US$0.026
dev        tokens=71434 (ctx 69807, output 1627) turns=10 26.5s US$0.066
reviewer   tokens=5330 (ctx 4881, output 449) turns=2 5.7s US$0.024
design     tokens=5522 (ctx 5121, output 401) turns=2 6.2s US$0.014
qa         tokens=5282 (ctx 4876, output 406) turns=2 5.4s US$0.013
...
TOTAL COST-1 status=approval revisions=0 tokens=130878 86.1s US$0.231
...
TOTAL COST-1 status=simulated_deploy revisions=0 tokens=130878 86.1s US$0.231
COST-1: simulated_deploy
```

## Autonomous mode

The owner writes an idea as an issue in a private inbox repository, even from a phone. A GitHub Actions job, on GitHub's machines or on the owner's own computer, then:

1. asks up to 3 rounds of questions, each with a recommended answer (or skips them on "decide por mim");
2. writes the PRD, decision records, architecture and a backlog of small deliveries, and waits for `ok`;
3. creates the repository and takes each delivery through the graph above: spec, dev, review, QA, CI, merge;
4. splits a task again whenever the dev runs out of time, retries every failure, and runs back to back until the Claude plan's usage limit; tampering or a risky change waits for the owner.

The runner can be the owner's own PC (a dedicated WSL distro), so it spends no Actions minutes.
Details: [17-autonomous.md](orchestrator/docs/17-autonomous.md), setup [18-autonomous-setup.md](orchestrator/docs/18-autonomous-setup.md), daily use [19-autonomous-operations.md](orchestrator/docs/19-autonomous-operations.md).

## Run it in 3 commands

Needs Node 24 or newer.

```bash
cd orchestrator
npm ci
npm run test:unit
```

The unit tests need no network, no model and no credentials (237 passed on 2026-12-17; `npm run test:int` adds 352 integration tests).

A real run (`npm run orch -- run "<request>" --repo <path>`) needs the Claude Code CLI logged in,
a `.env` copied from `orchestrator/.env.example`, and a target git repo.
Running `npm run orch` with no arguments prints the command list.
No live model run was executed for this README.

## Key decisions

- **Flow as a graph in code, not a prompt:** nodes and edges live in [`graph.ts`](orchestrator/src/graph.ts).
  - Tested in [`graph.part1.int.test.ts`](orchestrator/tests/graph.part1.int.test.ts).
- **Guardrails enforced in code:**
  - Token budget ([`flow-limits.ts`](orchestrator/src/flow-limits.ts)): optional, `0` turns it off (the default); when set, an overrun escalates, test "an exceeded token budget interrupts the ticket".
    A missing or non-numeric value throws instead of running without a limit.
  - Retry cap of 2 attempts: test "the cap of 2 attempts escalates to the CEO and a third never starts".
  - Reviewer and QA refuse to run if they authored the commit: test "self-approval blocked".
- **Irreversible actions need a human:** merge and deploy sit behind a LangGraph `interrupt()` in [`ceo-node.ts`](orchestrator/src/ceo-node.ts).
  - The approval is bound to the published commit SHA and the evidence is re-verified first ([`evidence.ts`](orchestrator/src/evidence.ts)).
  - Test "the merge is bound to the commit that was published and approved" in [`graph.part2.int.test.ts`](orchestrator/tests/graph.part2.int.test.ts).
- **Single prompt source:** [`orchestrator/agents/`](orchestrator/agents) is canonical; [`.claude/agents/`](.claude/agents) holds one-line pointer stubs.
  - Checked by [`conventions.int.test.ts`](orchestrator/tests/conventions.int.test.ts).
  - `loadPrompt` refuses to load a stub ([`run-agent.test.ts`](orchestrator/tests/run-agent.test.ts)).

## Go deeper

- [TEAM.md](TEAM.md) - the agent roster and how to reuse it.
- [CLAUDE.md](CLAUDE.md) - the rulebook the agents follow (instructions for the AI).
- [orchestrator/README.md](orchestrator/README.md) - orchestrator usage.
- [orchestrator/docs/](orchestrator/docs/README.md) - design notes, measurements and hardening, one file per phase.
- [docs/portfolio/](docs/portfolio/README.md) - the case study: problem, architecture, guardrails, evaluation, limits.

License: MIT ([orchestrator/LICENSE](orchestrator/LICENSE)).
