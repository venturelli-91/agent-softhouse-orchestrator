# Study notes: `lessons/*.txt`

On each ticket the graph can write short notes that teach the critical techniques the delivery used, in plain text, so the owner can study them and answer a CTO in an interview.

## Turn it on

`"lessons": "pt-BR"` in the repo's `.orchestrator.json` (or in the external config). The value is the language of the notes; empty, the default, writes none. `orch auto` turns it on for every project, new or existing.

## What comes out

One concept per file, at most two per delivery, plus `lessons/00-index.txt` (written by code). Every note has the same nine sections, because the agent fills fields and code renders them:

| Section | Answers |
|---|---|
| What it is, how it works | the theory, for any language or framework |
| How to recognize it in code | what to look for in unknown code, and what each sign guarantees |
| In this project | the files and the logic that make it work here |
| Another example | a different domain, small enough to follow by hand |
| Why this choice, alternatives and trade-offs | advantage, cost and when each other option would be better |
| Common mistakes, interview questions | how it breaks, and what a CTO would ask |

Critical means the delivery would not exist or be reliable without it, and a CTO would ask. Styling, configuration and plain forms give no note, and most small deliveries have none.

## How it runs

- `src/lessons.ts`, node `lessons`, between the last check (`load`) and `publish`. After QA, so a rejected attempt costs no notes; before the pull request, so they are part of it.
- The agent (`agents/lessons.md`) only reads. Code writes the files, commits them (`docs: add study notes on ...`) and scans that commit for secrets.
- It never blocks: an error, a refused name or a possible secret leaves the branch as QA approved it and adds a `lessons:` docs warning.
- Nobody reviews the text. It is a model's explanation: check it before relying on it.
- The notes stay out of the reviewer's diff and of the ticket budget. `MODEL_LESSONS` and `TURNS_LESSONS` tune the agent.

## Measured

One run each on the default model (Sonnet): a CSV to Parquet converter gave two notes (idempotent load, atomic file replace) in 81 s and US$0.18; a README title change gave none. The notes also pointed at real risks in the sample, such as a key that may not be unique. Tests: `tests/lessons.int.test.ts`.
