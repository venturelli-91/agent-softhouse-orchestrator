# `orch auto`: from an idea to merged pull requests, unattended

You write an idea as an issue, from a phone. A GitHub Actions job plans it, creates or clones the repository, and takes each delivery through the normal graph to the merge. Setup: [18-autonomous-setup.md](18-autonomous-setup.md). Daily use: [19-autonomous-operations.md](19-autonomous-operations.md).

## Flow

```
issue in the private inbox repo
  -> kickoff   one planner call: PRD, stories, decisions with their why, ordered backlog (at most 8)
  -> repo      clone the existing one, or create a new one from a fixed skeleton
  -> tickets   one at a time, each through the graph (dev, review, QA, CI, merge)
  -> policy    answers each pause, or holds the ticket for the owner
  -> issue     comments say what was delivered, what was decided and what waits
```

| File | Responsibility |
|---|---|
| `scripts/orch/auto.ts` | the command: wires everything below to the real world |
| `src/auto/inbox.ts` | issues and comments; only the repo owner's text counts |
| `src/auto/idea.ts` | reads the issue form (idea, repository, visibility) |
| `src/auto/kickoff.ts` | the planning call and the docs rendered from it |
| `src/auto/repo.ts` | create, clone, skeleton, "is it live?" |
| `src/auto/run.ts` | conducts one idea; all I/O is injected, so it is tested with fakes |
| `src/auto/policy.ts`, `risk.ts` | pause -> answer or hold; what counts as a risk. Pure functions, no model |
| `src/agent-user.ts` | runs agent-written code as another OS user |

`orch auto` starts `orch run` and `orch approve` as child processes, so an unattended ticket goes through the same code, locks and gates as a manual one.

## Language

Pull requests (title and body), code and docs are in English even when the idea is not: one rule in `src/run-agent.ts` reaches every role, manual tickets included. Commits follow the repository's own history. The app's texts for its users keep the language of the app or the idea. Comments on the issue have a fixed Portuguese frame around what the agents wrote.

## What it decides alone

| Pause | Answer |
|---|---|
| `discovery` | takes the defaults and lists them on the issue |
| `approval` without risk | approves: merge after green CI, deploy if configured, health check, rollback if degraded |
| `approval` with a risk | waits for the owner; the other ideas go on |
| `approval` with a criterion no test proves | waits, also in a new app |
| `host_review` | approves, because the machine is thrown away; the files still count as a risk |
| `no_change` | closes |
| `escalation` | one `retry` after a node error, then waits; a usage limit is left for the next run |

**Risk** is a triage flag (schema, permissions, public API, external integration, cost, security) **or** a sign in the diff (migrations, auth, host files, a new dependency). The diff check is there because a model sets the flags.

**Exception:** an app created by `orch auto` with no deploy yet does not wait for risks: no user can be hurt. It counts as live from its first deploy, or as soon as GitHub shows a deployment. An existing repository always counts as live.

## Security

- The job holds a GitHub token that can create repositories and merge. Agents, `npm install`, tests, deploy commands and local git run as the OS user `agent`: no sudo, no Docker, and no access to the token. `isolate.sh` proves it on every run and stops the job otherwise; CI tests it with real processes.
- Before git or `gh` uses the network in a checkout, every process of `agent` is killed and `.git/config` must hold only plain repository data, so a planted filter or credential helper never runs next to the token.
- Comments and issues from anyone but the owner are ignored.
- **What remains:** agents need the Claude token to work, so a malicious package could read it, and deploy credentials reach the deploy command. Revoke them if something looks wrong.

## Trade-offs

| Choice | Instead of | Why |
|---|---|---|
| GitHub Actions | a server | nothing to maintain; the cost is saving the state between runs |
| Separate private inbox repo | issues here | this repo is public, and state and ideas of private apps would leak |
| One idea and one ticket at a time | parallel tickets | no conflicts, predictable use of the plan limit |
| Another OS user | a container | the same tools work unchanged, and it is proved by a 40-line script |
| One stack for new apps | any stack | a skeleton that code can guarantee; an existing repo may use any stack |
| A single planning call | one call per role | about a third of the tokens, with the same three prompts |

Not done on purpose: watching production and opening fixes alone, inventing improvements, `webcheck` and `load` (they start a server outside the isolated user, so `orch auto` refuses them).
