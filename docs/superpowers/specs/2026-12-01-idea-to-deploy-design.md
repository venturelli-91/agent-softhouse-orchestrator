# Idea to deploy: kickoff phase + production simulation (design)

Status: approved by the CEO on 2026-12-01. Ticket A (kickoff) implemented in `feat/kickoff-demand`. 2026-12-03: the CEO
simplified part 2 to a `webcheck` extension (optional `build` with `NODE_ENV=production`, HTTP `checks`, server log tail);
the `prodsim` node and the `prod-tester` agent are not built. See `docs/superpowers/plans/2026-12-03-prodsim.md` and
`orchestrator/docs/16-webcheck.md`. Section 5 is kept as the original proposal.

## 1. Intent

Today `orch` takes **one request** to deploy well, but not an **idea**: nothing turns an idea into an architecture and
an ordered set of tickets, nothing covers a repo that starts empty, and nobody uses the built app the way production
would before the CEO approves. Goal: the software house goes from idea to deploy, for new products and for existing
repos, with everything documented, and with a test agent that runs the app as in production to catch errors early.

Source of the ideas (class notes, given): think in blocks (what moves together = S, how groups relate = D); few-shot
from the project's own code; specs with verifiable steps; loop for discovery, graph for delivery; roadmap business →
architecture/infra → ADRs → skills → specs → graph/CLI; show a skeleton early.

## 2. Goals, non-goals, anti-goals

- **Goals:** a kickoff phase that leaves architecture, decisions, standards and an ordered backlog in the repo; a
  walking skeleton as ticket zero for empty repos; a `prodsim` stage with a `prod-tester` agent before CEO approval;
  every part documented under `DOCUMENTATION.md`.
- **Non-goals:** automatic split of an idea into tickets inside the graph; running the backlog unattended; real
  staging infra (CEO decision 2026-11-20: projects have none); containers (decision 2026-11-15).
- **Anti-goals:** any merge, deploy or architecture choice without the CEO; parallel tickets; a second docs rule
  competing with `DOCUMENTATION.md`.

## 3. Approaches (CEO picked A)

| | Approach | Trade-off |
|---|---|---|
| **A** | Kickoff as an interactive loop (extend `/demand`) writing docs to the repo; the graph runs one ticket at a time and reads them | Little new code, graph barely changes; one human step between backlog and execution |
| B | Everything in the graph: architect/kickoff nodes, demand spawning child tickets | Most automatic; much new state, parallel tickets, highest cost; against "one ticket at a time" |
| C | Templates only (architecture, ADR, standards) + `CLAUDE.md` guidance | Almost free; does not deliver idea → deploy |

## 4. Part 1: kickoff (interactive, extends `/demand`)

Builds on PR #65 (`DOCUMENTATION.md`, still open), using its paths instead of new files.

1. **Detect the case.** No product code in the repo → greenfield; otherwise existing.
2. **Existing repo:** `tech-lead` reads the code and writes what is there, not what it wishes:
   - `docs/architecture/`: blocks (what moves together), their dependencies (who depends on whom, through what
     interface), one Mermaid diagram;
   - `docs/code-standards.md`, section "Reference implementations": per pattern (endpoint, component, test,
     migration...) **one real file path** to copy from. This is the few-shot: the dev reads the file, not a prose rule.
3. **Greenfield:** business spec (`docs/specs/`), architecture blocks, runtime/deploy shape (where it runs, deploy
   command, health URL, env var **names**), one ADR per structural choice (stack, hosting, database) in `docs/decisions/`.
4. **Backlog** in `docs/backlog.md`: ordered tickets, each a ready `orch run` request with acceptance criteria and the
   block it touches. Greenfield ticket zero is the **walking skeleton**: scaffold, one passing test, a health endpoint,
   the `prodsim` config, the deploy config. The CEO sees something running before any feature.
5. **CEO gates:** approve architecture + ADRs; approve the backlog. Pending decisions go to `orch demand ask`.
6. **Target `CLAUDE.md`** gets one line pointing to `docs/architecture/` and `docs/code-standards.md` (the dev receives
   `CLAUDE.md`, capped at 8,000 chars, and reads the files itself in the worktree).
7. **Execution:** `orch demand new "<idea>"`, then `orch run --demand <id> "<ticket>"` per backlog line, in order.

## 5. Part 2: `prodsim` stage + `prod-tester` agent (superseded 2026-12-03, see Status)

**Where:** new graph node after `load`, before `publish`, so findings reach the dev before the CEO. Runs when the
external config has `prodsim` and the ticket specialty serves HTTP or UI (`frontend`, `backend`, `fullstack`,
`integrations`). Off by default.

**Config** (external only, `ORCH_HOME/config.json` → `repos["<abs path>"].prodsim`, like `webcheck`/`load`, because it
runs commands on the host):

| Key | Meaning |
|---|---|
| `build` | Plain command, e.g. `npm run build` |
| `serve` | Plain command that starts the built app, e.g. `npm start` |
| `base_url` | localhost or 127.0.0.1 only |
| `services`, `seed` | Optional plain commands (local database up, synthetic seed data) |
| `env` | Host var names passed through; values never stored, masked in output |
| `timeout_s` | Caps the whole stage, default 600 |

**Code part (zero tokens):** runs `services`, `seed`, `build`, then `serve` with `NODE_ENV=production` (set only here;
the dev env keeps it out), waits for `base_url`, and captures server stdout/stderr to a log file. A failed build or an
app that does not start goes back to the dev without spending tokens on the agent.

**Agent part (`prod-tester`, new role):** read-only (no edits, no commits), browser via Playwright MCP for UI, HTTP for
APIs. Receives the acceptance criteria, the diff stat, `base_url` and the server log path. It:
1. walks every acceptance criterion against the running build;
2. explores 3-5 abuse paths around the change (empty/invalid input, reload, back navigation, unknown ids, double submit);
3. reads browser console, network failures and the server log;
4. returns JSON findings `{severity, where, repro, evidence}`.

**Code backstop:** any uncaught exception or 5xx in the server log is a finding even if the agent missed it.

**Outcome:** a `high` finding goes back to the dev as `prodsim: ...` (one revision); `low` ones go to `backlog.jsonl` as
caveats (existing flow). A pass puts one line in the PR body and the approval request; the report is saved as
`ORCH_HOME/prodsim-<id>.json`.

**Independence:** different role from the dev, no write tools, cannot be the commit author (existing check).
**Versus `qa-automation`:** QA judges code and tests against criteria; `prod-tester` only uses the built app.

## 6. Documentation (mandatory)

- Each part updates, in its own PR: `orchestrator/docs/11-reference.md` (config), `.claude/commands/demand.md` (kickoff),
  `orchestrator/docs/16-webcheck.md` (build and checks). The graph lives in `orchestrator/docs/14-graph.md`; part 2
  adds no node or edge, and no role, so `TEAM.md` does not change.
- Every file at most 150 lines (`DOCUMENTATION.md` rule 2).
- **Conflict found:** `project_docs` accepts at most 10 paths, while `DOCUMENTATION.md` lists ~15 topic files. My call:
  raise the cap to 30 in the kickoff ticket; otherwise "everything documented" cannot hold under `orch`.

## 7. Order (one ticket at a time)

1. Merge PR #65 (it touches `demand.md`; both build on it).
2. Ticket A: kickoff in `/demand` + `project_docs` cap.
3. Ticket B: `webcheck` build + HTTP checks (simplified by the CEO on 2026-12-03; no new node or agent).
4. Later, only if the manual step hurts: `orch` reads `docs/backlog.md` and proposes the next ticket.

## 8. Calls made by Claude (CEO to check)

- Reuse `DOCUMENTATION.md` paths; reference implementations live in `code-standards.md`, no new `PATTERNS.md`.
- `prodsim` placed before `publish`, off by default, external config only.
- `prod-tester` is graph-only in v1; the interactive `/ticket` keeps `qa-automation` with Playwright.
- Severity split high → dev, low → backlog caveat.

## 9. Left to the builder

Log patterns for the backstop per stack; exact `prod-tester` tool allowlist; how `services` are stopped after the
stage; token budget share for the agent inside `TOKEN_BUDGET_TICKET`.

## 10. Risks

- Prod build runs repo code on the host: accepted ceiling (2026-11-15), same as `webcheck`/`load`.
- Token cost per UI/API ticket grows by one agent session; measure on the first runs before defaulting it on.
- A local prod build is not production (no CDN, real data, real secrets); `verify_deploy` and `orch watch` remain
  the post-deploy net.
