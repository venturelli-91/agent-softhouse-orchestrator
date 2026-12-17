# Using `orch auto`

## Ask for something

In the inbox repository: **New issue > Ideia**.

| Field | Meaning |
|---|---|
| Ideia | what you want and for whom |
| Repositório | empty creates a new project; a name changes that repository |
| Visibilidade | private unless you pick public; only for a new app |

Within a few minutes it answers with what it understood and its questions. Then:

1. Answer in your own words, or `ok` to accept every recommended answer. A question you skip keeps the recommended one.
2. After at most 3 rounds it shows the PRD. `ok` starts the work; anything else is a correction and brings a new PRD.
3. The next comment has the repository. From there it goes alone.

Write `decide por mim` in the idea or in a comment to skip the questions and the approval: it decides, starts, and lists what it decided.

If the product uses AI, put your real examples in `evals/private/` (git ignores it) and run the evaluation command in its README with your own key before you use it, and again after any change to the prompt or the model. Below the minimum agreed in the PRD it exits with an error and lists the examples that failed.

## Answer

Comment on the issue when it says it is waiting:

| You write | Effect |
|---|---|
| `ok` (also `sim`, `pode`, `aprovado`) | go on: approve, or try again after an error |
| `cancelar` | during the questions or the PRD: ends the idea, nothing was created. Later: drops this delivery and goes to the next |
| anything else | an instruction for the developer, which comes back through review |
| `app: ...` | an instruction for the developer even when it looks like a setting of the orchestrator |

Merging the pull request yourself on GitHub also counts as `ok`. To stop an idea, close the issue or remove the label `orch`.

### Every instruction counts now

A comment is never kept "for the next delivery":

- **A delivery under way** gets it at its next step, before any default answer. The ticket goes back to the dev.
- **A delivery that has not started** gets it in its request.
- **A delivery that already ended** (its pull request waits for your merge, or its deploy was rolled back) cannot change any more. The instruction becomes a new delivery right after it, and the issue says so.
- **A setting of the orchestrator** (token budget, daily cap, minutes per run) is not sent to the dev. The issue answers with the variable and where to change it: `env:` of the **Work** step in the inbox workflow.

Each instruction becomes an acceptance criterion of the ticket, `Owner instruction: <your text>`. Triage and the planner keep it, the reviewer judges it like any other criterion, and the dev must link it to a test. If the dev can only prove it by hand, the approval waits for you. When the delivery ends, the issue shows a table: what you asked, the commit, and the test that proves it.

## When it runs

On a new idea, on your comment, every 6 hours, and by hand (Actions > orch > Run workflow). One run at a time; a run that ends with work left starts the next at once. The queue is read from the open issues, so a missed event loses nothing.

## State

`ORCH_HOME` (tickets, idea files) and the checkouts are saved as the private artifact `state` at the end of every run, also after a failure, and restored by the next. A run cut off by a shutdown saves nothing: the next starts from the last saved state and redoes the task under way. The last two are kept. Losing it does not lose code: pull requests and repositories are on GitHub. An idea in progress would be planned again.

## Problems

| Symptom | Cause and what to do |
|---|---|
| Job fails at "Is there anything to do?" | a secret is missing: [18-autonomous-setup.md](18-autonomous-setup.md) |
| Job fails at "Isolate the agent user" | the runner image or your machine changed and the proof failed. Nothing ran. Read the message and fix `isolate.sh` or the machine |
| Runs wait in "Queued" | your own runner is off: turn the PC on and sign in. A run waits up to 24 hours |
| "no CI checks found, not merging" | the repository has no CI, or the token cannot read Actions |
| "base is red" | the repository's own tests fail before any change; fix them or open an idea for it |
| Nothing new, no comment | the plan limit was reached; the next run continues. The job log says `later` |
| `Resource not accessible by personal access token` | a permission is missing in the GitHub token |
| "a versão anterior" in a comment | a deploy failed its health check and was rolled back; the code is still on `main` |

Every job log has one line per command (`orch approve ... -> 0`) and the outcome of each issue (`done`, `waiting`, `later`).

## Tests

- `tests/auto-run.test.ts`, `tests/auto-policy.test.ts`: every policy line and every way to resume, with fakes.
- `tests/auto-cli.int.test.ts`: the real command, graph, git, publisher and merge gates; only the model and the `gh` program are fakes.
- `tests/isolated.int.test.ts`: real second user, in the CI job `isolated`.
