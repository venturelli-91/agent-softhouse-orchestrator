# Delivery specs: the plan of each ticket, written before the code

With `"specs": true` in the repo's `.orchestrator.json` (or in the external config), every ticket gets a technical spec between planning and the dev. `orch auto` turns it on for every project, new or existing.

## Why

Without a spec the dev decides files, tests and edge cases while it codes, and review finds the gaps afterwards, one round at a time. A spec written from the code as it stands moves those choices before the first line, where they are cheap to change and the owner can see them.

## What it holds

The `spec` agent (role `spec`, prompt `agents/tech-lead.md`, read-only) reads the worktree and answers a fixed schema (`DeliverySpec` in `src/spec-node.ts`):

| Field | What it is |
|---|---|
| `title` | what the delivery does, in plain words; a leading code such as `T-7:` is cut by code |
| `goal`, `why_now` | the outcome and why it comes now |
| `scope_in`, `scope_out`, `risks` | what it covers, what it must not do, what can go wrong |
| `contract`, `rules`, `data` | optional: only when an interface, a business rule or stored data changes |
| `files` | each file to change or create, and the change |
| `tests` | file, exact name, what it proves and why it fails without the change |
| `acceptance` | step, exact command, expected output |
| `docs_to_update` | docs the change makes stale |
| `decisions` | each open choice, with why; `risky` when it changes a public interface, stored data, permissions, security, cost or an external integration, or is hard to undo |

## How the graph uses it

- **Dev:** gets the spec and must write its tests first, with those exact files and names. Each spec test becomes a criterion (`Spec test: <file>::<name>, proving ...`), so the existing evidence check rejects a commit that leaves one out, before any review runs.
- **Reviewer:** checks the diff against the files, the tests and the scope out. Code for something the spec excluded rejects.
- **QA:** checks each step of "How to check". Running the commands itself comes with the spec-driven implementation.
- **Design:** checks the screens against the scope and decisions.
- **File:** code renders `docs/specs/<NN>-<title>.md` (at most 150 lines a file, split into `-1`, `-2` past that) and commits it as `docs: add the spec of <title>` right after the dev's verified commit, so the ticket's base never moves and the reviewer sees spec and code together. A write problem is a `spec:` docs warning, never a block.

Adopted changes (`orch adopt`) and incident tickets skip the spec: the code already exists, or there is no time for one.

## When it waits for the owner

The graph pauses with type `spec` when a decision is `risky` or a risk rule of the ticket's flags is active ([20-risk-evals.md](20-risk-evals.md)). The pause carries the goal, the decisions and the active flags.

| Answer | Effect |
|---|---|
| `orch approve <id>` | the dev starts from the spec |
| `orch approve <id> "<change>"` | the text becomes an owner instruction and the spec is written again with it; the old spec tests are replaced |
| `orch reject <id>` | the ticket closes |

In `orch auto` ([17-autonomous.md](17-autonomous.md)): a risky spec in a live app waits; otherwise it goes on and the issue lists its decisions, so the owner can still change them with a comment.

A ticket with a risk (a flag of triage) in a live app therefore waits twice: at the spec, before any code, and at the approval of the pull request. That is deliberate. The first ok approves a plan, while the second approves the code that was really written, and the diff can bring risks the plan did not show (a new dependency, a migration, host files). A spec held only for a decision marked risky waits once, unless the diff then shows a risk.

## Cost

One more agent call per ticket, before the dev, on `MODEL_SPEC` / `TURNS_SPEC` (15 in `.env.example`, like the dev: it reads every file it lists) or the defaults. It counts in the ticket budget and the daily cap. Tests: `tests/spec.int.test.ts`.
