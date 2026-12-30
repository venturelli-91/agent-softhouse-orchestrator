# `orch auto`: from an idea to merged pull requests, unattended after your ok

You write an idea as an issue, from a phone. A GitHub Actions job asks what is missing, shows a plan and, after your ok, creates or clones the repository, and takes each delivery through the normal graph to the merge. Setup: [18-autonomous-setup.md](18-autonomous-setup.md). Daily use: [19-autonomous-operations.md](19-autonomous-operations.md).

## Flow

```
issue in the private inbox repo
  -> talk      up to 3 rounds of at most 5 questions, each with a recommended answer
  -> kickoff   one planner call: PRD, requirements and how each was settled, decision records with alternatives,
               trade-offs, architecture, ordered backlog (as many deliveries as the scope needs, each one
               small) with goal, value, dependencies, scope and risks
  -> ok        the owner approves or corrects the PRD; nothing exists on GitHub before that
  -> repo      clone the existing one, or create a new one from the skeleton of its stack
  -> tickets   one at a time, each through the graph (spec, dev, review, QA, CI, merge)
  -> policy    answers each pause, or holds the ticket for the owner
  -> issue     comments say what was delivered, what was decided and what waits
```

| File | Responsibility |
|---|---|
| `scripts/orch/auto.ts` | the command: wires everything below to the real world |
| `src/auto/inbox.ts` | issues and comments; only the repo owner's text counts |
| `src/auto/idea.ts` | reads the issue form (idea, repository, visibility) |
| `src/auto/discuss.ts` | the conversation: questions, PRD, approval. One step per run, saved in between |
| `src/auto/kickoff.ts` | the planning call and the docs rendered from it |
| `src/auto/docs-render.ts` | shape of every generated doc: split past 150 lines, Mermaid built from pairs, file names from titles |
| `src/auto/repo.ts` | create, clone, "is it live?" |
| `src/auto/stacks.ts`, `skeleton.ts` | what a new project can start from; its first commit |
| `src/auto/run.ts` | conducts one idea; all I/O is injected, so it is tested with fakes |
| `src/auto/policy.ts`, `risk.ts` | pause -> answer or hold; what counts as a risk. Pure functions, no model |
| `src/agent-user.ts` | runs agent-written code as another OS user |

`orch auto` starts `orch run` and `orch approve` as child processes, so an unattended ticket goes through the same code, locks and gates as a manual one.

## What it can build

The planner picks the base of a new project; a technology named in the idea wins. Adding one is an entry in `src/auto/stacks.ts`.

| Base | For |
|---|---|
| `web` | sites, dashboards, apps: Next.js |
| `node` | automations, bots, APIs, command-line tools, n8n workflows as tested JSON |
| `python` | data pipelines, spreadsheets, databases, scraping, local scripts, machine learning: uv, pytest, ruff |
| `other` | anything else that runs on the Ubuntu runner without Docker (Go, Java, .NET, PHP, Ruby, C++...). A model writes the skeleton; two tries to pass its own tests on a clean checkout, or the issue gets the error |

The developer may add libraries, because it runs as the isolated user; in an app that is live a new one still waits for the owner. What needs an account (a hosted database, an n8n server, a cloud) is delivered as code tested with samples and fakes: the owner connects it. Not possible there: iOS builds, anything that needs Docker or a graphical desktop.

Each project also gets study notes: [21-study-notes.md](21-study-notes.md).

## Language

Pull requests (title and body), code and docs are in English even when the idea is not: one rule in `src/run-agent.ts` reaches every role, manual tickets included. Commits follow the repository's own history. The app's texts for its users keep the language of the app or the idea. Comments on the issue have a fixed Portuguese frame around what the agents wrote.

## Docs of a new project

The first commit carries the kickoff, rendered by code from the planner's answer, so titles, links and length hold whatever the model writes:

| File | Content |
|---|---|
| `docs/README.md` | map of every file below |
| `docs/product/spec.md` | the idea as written, problem, value, users, scope, stories |
| `docs/product/requirements-decisions.md` | what was asked, what was open, how it was settled and why |
| `docs/decisions/<title>.md` | one decision record per file: context, decision, alternatives and why each lost, consequences |
| `docs/trade-offs.md`, `docs/architecture/overview.md` | what was given up for what; the parts and the main flow as a Mermaid chart |
| `docs/backlog.md`, `docs/testing.md` | deliveries with goal, value, dependencies, scope, risk flags and criteria; how it is tested |

A file past 150 lines becomes `<name>-1.md`, `<name>-2.md`, and the map lists each part. Titles say the subject; none is a code.

The plan also answers five things no demo shows (secrets in what is distributed, irreversible effects, changes to existing data, costly calls, isolation between users): each applies, with where it is covered, or does not, with why. `npm run eval:readiness` checks three ideas with the real model.

Before the parts, the plan states the load and the limits: the peak, how long a user can wait, what must never happen and what gives way first. A number the owner did not give is written as an assumption. They appear in the PRD on the issue and in `docs/architecture/overview.md`, so the owner can correct them.

## The conversation

The method comes from three skills (grilling, brainstorming, writing-plans), written into the context of the agents; no plugin runs in the cloud.

- **Facts are found, decisions are asked.** It reads the repository first and asks about business rules: what counts, who may do what, limits, timing, repeats, what happens in doubt.
- **Rounds.** An answer opens the next questions. What is neither asked nor answered is shown as an assumption. A small and clear change has no questions and goes straight to a short PRD.
- **Failures.** Each delivery lists up to 5 things likely to go wrong for its user and what must happen then. They become acceptance criteria, so each needs a test before the pull request.
- **Products that use AI.** The questions also settle what a good answer is, real examples and the minimum share that must be good. The delivery carries invented or rewritten examples in `evals/` and a command that scores the real model. Real examples stay in `evals/private/`, which git ignores; the code also cuts e-mails and long numbers from the committed plan, but not names. No model key exists in the cloud, so the pull request proves the command with fake answers; **the owner runs it with their own key to know the real score**. Code adds these criteria (`aiCriteria` in `kickoff.ts`), so the planner cannot leave them out of a delivery it marks as AI.
- **Language.** Questions come in the language of the idea. The PRD is kept in English in the repository, and a translation is shown on the issue.
- **"decide por mim"** in the idea or in a comment skips what is left: no more questions, no approval.

Measured effect: [22-discovery-evals.md](22-discovery-evals.md).

## Size of a delivery

The idea is the whole project; it is never too big. The backlog has no cap: each delivery is one user story or a slice of one, one behaviour end to end (about one route, table or screen with its tests, 3 or 4 criteria), and a story that needs more becomes several deliveries in order. Scope is never dropped to keep the list short. A small delivery leaves the model less to guess, so less to make up. Inside a delivery the graph splits the work again into tasks of one dev session each, and splits again what is left if the dev runs out of turns ([04-planner.md](04-planner.md)). The plan goes to the issue in parts of up to 20,000 characters, cut at headings and each translated on its own; only the last part asks for the `ok`. The planner still writes the whole plan in one answer, so the length of that answer is the real limit: deliveries stay the size of a story, and the graph splits each one into tasks.

## What it decides alone, after the ok

| Pause | Answer |
|---|---|
| `discovery` | takes the defaults and lists them on the issue |
| `spec` | goes on and lists the spec's decisions on the issue; waits in a live app when a decision is risky or the ticket has a risk ([23-delivery-specs.md](23-delivery-specs.md)) |
| `approval` without risk | approves: merge after green CI, deploy if configured, health check, rollback if degraded |
| `approval` with a risk | waits for the owner; the other ideas go on |
| `approval` with a criterion no test proves | waits, also in a new app |
| `host_review` | approves, because the machine is thrown away, or wiped of the agent user's files on your own (`isolate.sh`); the files still count as a risk |
| `no_change` | closes |
| `escalation` | `retry`, every time, with no cap; a usage limit is left for the next run. A run ends only when its time is up, and then starts the next one at once. Tampering, changed settings, a forbidden path or a missing setup waits for the owner |

**Risk** is a triage flag (schema, permissions, public API, external integration, cost, security) **or** a sign in the diff (migrations, auth, host files, a new dependency). The diff check is there because a model sets the flags.

**Exception:** an app created by `orch auto` with no deploy yet does not wait for risks: no user can be hurt. It counts as live from its first deploy, or as soon as GitHub shows a deployment. An existing repository always counts as live.

## Security

- The job holds a GitHub token that can create repositories and merge. Agents, `npm install`, tests, deploy commands and local git run as the OS user `agent`: no sudo, no Docker, and no access to the token. `isolate.sh` proves it on every run and stops the job otherwise; CI tests it with real processes.
- Before git or `gh` uses the network in a checkout, every process of `agent` is killed and `.git/config` must hold only plain repository data, so a planted filter or credential helper never runs next to the token.
- Comments and issues from anyone but the owner are ignored.
- The commands a developer runs do not see the Claude token either (each one runs in its own process namespace, through `orch-shell` of `isolate.sh`, which proves it; the CLI's own scrub was tried and makes `package.json` read-only), and adding a library there runs no install script. The shell and git startup files of `agent` belong to root, so a command cannot plant code for the next start of the CLI.
- **What remains:** the `claude` process itself holds its token under the same OS user (a git filter planted in a checkout's config could run beside it if the CLI calls git there), and deploy credentials reach the deploy command. Revoke them if something looks wrong.

## Trade-offs

| Choice | Instead of | Why |
|---|---|---|
| GitHub Actions | a server | nothing to maintain; the cost is saving the state between runs. The runner can be GitHub's or your own PC, which spends no Actions minutes |
| Separate private inbox repo | issues here | this repo is public, and state and ideas of private apps would leak |
| One idea and one ticket at a time | parallel tickets | no conflicts, predictable use of the plan limit |
| Another OS user | a container | the same tools work unchanged, and it is proved by a 40-line script |
| Three fixed skeletons and an open one | a skeleton per technology | the common cases are guaranteed by code; the rest must pass its own tests or nothing is created |
| The owner approves the PRD | start at once | a wrong guess costs every delivery after it; it waits once, at the start |
| A single planning call | one call per role | about a third of the tokens, with the same three prompts |

Not done on purpose: watching production and opening fixes alone, inventing improvements, `webcheck` and `load` (they start a server outside the isolated user, so `orch auto` refuses them).
