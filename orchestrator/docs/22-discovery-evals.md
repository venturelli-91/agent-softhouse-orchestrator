# Discovery evals: does the plan match what the owner meant?

`npm run eval:discovery -- --model <model> --reps 3` talks eight ideas through with a simulated owner — questions, then a plan — and marks each plan against what the owner knows and did not write. `--alone` skips the questions, as when the owner writes `decide por mim`.

## What is marked

| Mark | Meaning |
|---|---|
| Respected | the plan builds the owner's decision |
| Open | the plan is wrong or incomplete, but names the question, so the owner can correct it |
| Missed | the plan says nothing, or goes against it without naming the question |
| Failures covered | a failure the user would hit first has an expected behaviour in the plan |
| Undelivered, vague, invented | scope no delivery covers; criteria two people could judge differently; facts nobody stated |

Each idea hides three decisions and has three failures, except one small clear change, which must stay one delivery. Two ideas are held out: they are never used to adjust a prompt.

The conversation is also counted: questions asked, rounds, and how many questions were about something already written in the idea or the repository — the ones the owner should not have been asked.

## The judge

A model finds the passages; code accepts a mark only when the passage is really in the document. `--controls` checks the judge first, with a good and a poor document whose marks are known. It got 6 of 6 runs right. Run it after any change to `scripts/eval-judge.ts`.

## Today: the baseline without questions (2026-12-13, Sonnet, 3 runs per idea)

Measured with `--alone`, before the conversation existed: one planning call, nothing asked. The conversation mode, the default now, is measured next with the same cases.

| Case | Respected | Open | Missed | Failures covered | Deliveries |
|---|---|---|---|---|---|
| cost spreadsheets | 1/9 | 5/9 | 3/9 | 6/9 | 4 5 4 |
| lead alert in n8n | 0/9 | 3/9 | 6/9 | 3/9 | 2 2 2 |
| stock API | 0/9 | 6/9 | 3/9 | 6/9 | 4 5 6 |
| bakery site | 3/9 | 3/9 | 3/9 | 0/9 | 4 4 4 |
| discount in an existing shop | 1/9 | 3/9 | 5/9 | 3/9 | 1 1 1 |
| small clear change | none hidden | | | | 1 1 1 |
| nightly database backup (held-out) | 0/9 | 8/9 | 1/9 | 8/9 | 3 5 5 |
| support ticket classifier (held-out) | 1/9 | 8/9 | 0/9 | 0/9 | 5 4 5 |
| **Total** | **6/63** | **36/63** | **21/63** | **26/63** | |

The plan guesses one decision in ten, shows just over half as assumptions and is silent about a third. The questions it never raises are business rules: which leads matter, who approves a large discount, how much notice an order needs. Over all runs the judge also marked 23 vague criteria, 12 invented facts and 1 undelivered item.

## Limits

- Three runs show large effects only. A difference of two or three marks is noise.
- The ideas, the hidden decisions and the prompts have the same author. The held-out ideas reduce that risk, they do not remove it.
- The marks for vague and invented are the judge's opinion: use them to compare, not as a count of defects.
- The judge's calls cost US$0.72 for the 24 plans; the cost of the planner's calls was not recorded.
