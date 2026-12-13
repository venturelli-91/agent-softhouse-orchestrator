# The team

One roster, one prompt source. The prompt of every role lives in `orchestrator/agents/<role>.md`, which is what `orch` feeds to `claude -p` (one node of the graph per role). `.claude/agents/<role>.md` is a stub (frontmatter plus a one-line pointer) so the interactive flow (`/request`, `/ticket`, `/demand`) reads the same prompt. `design-reviewer` and `docs` exist only in `orchestrator/agents/`.

`orchestrator/tests/conventions.int.test.ts` fails if a stub body drifts from the pointer line or points to a missing prompt; `orchestrator/tests/team.test.ts` fails if the graph asks for a role whose prompt is missing.

## Roster

| Tier | Role | When it runs in the graph |
|---|---|---|
| Intake | `triage` | every request: area, priority, flags, clear or ambiguous |
| Intake | `discovery` | only when triage says the request is unclear: asks the CEO up to 5 problem-first questions before the planner |
| Intake | `demand-analyst`, `product-manager`, `tech-lead` | only when triage says the request is ambiguous (planner node); incident tickets go straight to the planner and adopted trees to the dev, never through discovery |
| Build | `dev-frontend`, `dev-backend`, `dev-fullstack`, `dev-mobile`, `dev-integrations`, `ai-engineer`, `data-engineer` | one per ticket, chosen by triage `specialty` |
| Quality | `code-reviewer` | every ticket |
| Quality | `qa-automation` | every ticket, after the reviewer |
| Quality | `security`, `performance`, `evals-engineer` | added to the review when the ticket flags `touches_security` or `touches_permissions`, `touches_performance`, `touches_ai` |
| Operate | `docs` | before review, updates the repo's `project_docs` (only when the config lists them) |
| Operate | `lessons` | after QA, writes study notes on critical techniques (only when the config sets `lessons`) |
| Operate | `knowledge-manager` | postmortem of an incident |
| Operate | `watchdog` | `/daily-brief` and `/watchdog-scan` ritual; the rule-based sweep is `alerts()` in code, no model |
| Operate | `devops-sre` | interactive flow only: deploy in the graph is done by code, after the CEO |

Nobody approves their own delivery: the reviewer and QA cannot be the commit author (checked in code).

## Using the team in another project

- **Interactive flow:** copy `.claude/`, `CLAUDE.md` and `orchestrator/agents/` to the project root (the stubs in `.claude/agents/` point to it).
- **Orchestrator:** copy `orchestrator/` to the project root, then `cd orchestrator && npm ci && cp .env.example .env`. The graph uses `orchestrator/agents/` by default; point `AGENTS_DIR` elsewhere to use your own prompts.
- **Per project:** the project's own `CLAUDE.md` (conventions) and `.orchestrator.json` (test command, merge mode, deploy) shape the team's behavior without editing any prompt.
- **Which devs a project has:** `specialties` in `.orchestrator.json` limits what triage may route to (default: all seven). `orch init --team <all|web|api|mobile|ai>` writes a ready-made list; edit it by hand for anything else. Triage is told the list and an answer outside it escalates to the CEO. The review gates (`security`, `performance`, `evals-engineer`) stay driven by the ticket's flags, so they need no per-project setting.
