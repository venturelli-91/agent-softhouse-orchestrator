# Task 4 — Planner node

Unclear route: `triage -> discovery -> planner -> dev`. `discovery` asks the CEO; the planner
never asks.

## Behavior

- Runs after `discovery` (or straight after triage for incidents), only when triage returns
  `clear=false`. It receives the discovery briefing and the triage summary. An unclear triage
  does not pass criteria on (`criteria=[]`).
- **One call** with `demand-analyst` + `product-manager` + `tech-lead` concatenated as
  the system prompt (the "sequence" is the order of the files). Three calls would triple
  the context; the brief prioritizes tokens.
- Output = triage output. `clear=true` with criteria: fills title, priority, specialty, flags
  and criteria, and proceeds to the dev. Without closed criteria it escalates to the CEO and
  the ticket can only abort; the questions belong to `discovery`.
- `planner` role: read-only (same table as triage). Turns in `TURNS_PLANNER`;
  model/effort inherit `*_DEFAULT`.
- Rounds of questions are capped in `discovery` (2 pauses), not here.

## Size: split up front, split again when the dev runs out of turns

- Triage and planner fill `split` with as many ordered tasks as the work needs, with no cap. Each task is sized to one
  dev session (and names `TURNS_DEV` when it is set): about one test and one route,
  table or screen.
- When the dev uses every turn (`max_turns`, only when `TURNS_DEV` is set) or hits the node timeout on its first pass,
  the ticket does not go to the CEO.
  The `resplit` node (planner role, tech-lead prompt) sees the commits and the uncommitted work,
  and splits only what is left of the current task (or of the whole ticket, if it had no tasks)
  into 2 or more smaller tasks. Earlier and later tasks stay the same.
- A task made by `resplit` that runs out of turns again is split again, as many times as it takes.
  Only the token caps stop it: the ticket budget and `TOKEN_CAP_DAILY` (when set).
- Two timeouts in a row go to the CEO: that is a hanging command (watch mode, a server, a prompt), not size, and a
  timed-out run reports no usage, so no cap counts it.
- The CEO is also asked when the dev runs out of turns on a revision or on adopted code.
  The message says to answer with a smaller scope. `orch auto` holds such
  an escalation without its automatic retry, because the same work with the same turns fails the same way.

## Tests (fake nodes)

`an ambiguous request goes through the planner ...`, `a planner without criteria
escalates ...`. The discovery tests cover the questions.

## Real-model validation

Historical (Phase 4, before `discovery`): with "Add a discount to the cart" the planner itself
asked 5 scoping questions (`08-real-repo-validation.md`). That job now belongs to `discovery`.

## Out of scope

devops, watchdog, branch push and PR opening by the code (next tasks of Phase 2).
