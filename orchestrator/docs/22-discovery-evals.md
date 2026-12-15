# Discovery evals: does the plan match what the owner meant?

`npm run eval:discovery -- --model <model> --reps 3` talks nine ideas through with a simulated owner — questions, then a plan — and marks each plan against what the owner knows and did not write. `--alone` skips the questions, as when the owner writes `decide por mim`.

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

## The baseline without questions (2026-12-13, Sonnet, 3 runs per idea)

Measured with `--alone`, before the conversation existed: one planning call, nothing asked. The ninth idea did not exist yet.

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

## With questions (2026-12-13, Opus planner, Sonnet judge, Haiku owner, 3 runs per idea)

| Case | Respected | Open | Missed | Failures covered | Questions | Rounds | Asked what was known |
|---|---|---|---|---|---|---|---|
| cost spreadsheets | 8/9 | 0/9 | 1/9 | 8/9 | 31 | 7 | 6 |
| lead alert in n8n | 6/9 | 0/9 | 3/9 | 8/9 | 40 | 9 | 4 |
| stock API | 9/9 | 0/9 | 0/9 | 8/9 | 43 | 9 | 0 |
| bakery site | 9/9 | 0/9 | 0/9 | 4/9 | 30 | 7 | 7 |
| discount in an existing shop | 9/9 | 0/9 | 0/9 | 7/9 | 40 | 9 | 5 |
| small clear change | none hidden | | | | 0 | 0 | 0 |
| nightly database backup (held-out) | 9/9 | 0/9 | 0/9 | 7/9 | 26 | 7 | 4 |
| support ticket classifier (held-out) | 9/9 | 0/9 | 0/9 | 9/9 | 35 | 7 | 3 |
| **Total** | **59/63** | **0/63** | **4/63** | **51/63** | 245 | 55 | 29 |

Respected 6/63 → 59/63, missed 21/63 → 4/63, failures covered 26/63 → 51/63. The questions surface the business rules the baseline guessed: nothing is left open for the owner, and the four remaining misses are all silent. The small change stays one delivery with no questions, as it must. Over all runs the judge also marked 20 vague criteria, 13 invented facts and 0 undelivered items.

Two things changed at once from the baseline: the questions and the planner model (Opus instead of Sonnet). The jump is their combined effect, not the conversation alone; the held-out ideas stay at 9/9 and 9/9, which argues the gain is not only the model. Attributing it means rerunning the conversation on Sonnet, and the baseline on Opus.

The conversation is not free: 29 of 245 questions (12%) were answerable from the idea or the repository, so the owner would have been asked what they had already said. It also plans more deliveries than the baseline (the discount case, for example, grows from one line to six or seven).

## Products that use AI (2026-12-14, Sonnet, Haiku owner, 3 runs per idea)

Before and after asking for the quality of the answers and writing the evaluation into the criteria ([17-autonomous.md](17-autonomous.md)). Both columns have the conversation.

| Case | Respected | Failures covered | Plans with a way to measure the AI |
|---|---|---|---|
| review reply drafts with AI | 1/9 → 9/9 | 4/9 → 8/9 | 0/3 → 3/3 |
| support ticket classifier (held-out) | 8/9 → 8/9 | 8/9 → 9/9 | 0/3 → 3/3 |
| small clear change | none hidden; still one delivery, no questions | | none, as it must |

Questions stay about the same (58 → 59 over six conversations), but 12 instead of 3 asked what was already known. The first idea was written for this change, so its gain shows that the questions are asked, not how well they do on any idea; the held-out one shows that nothing got worse. After the text changed to keep real examples out of the repository, two more conversations on the first idea gave 4/6 respected and 6/6 failures covered; in both misses the simulated owner had not told the point. What is not measured: whether a product built from such a plan ships a good evaluation.

## Limits

- Three runs show large effects only. A difference of two or three marks is noise.
- The ideas, the hidden decisions and the prompts have the same author. The held-out ideas reduce that risk, they do not remove it.
- The marks for vague and invented are the judge's opinion: use them to compare, not as a count of defects.
- The judge's calls cost US$0.72 for the 24 baseline plans and US$1.27 for the conversation (judge plus the simulated owner); the planner's and discovery's calls were not recorded.
