# Risk evals: does the review catch what the tests do not?

`npm run eval:review -- --models <model> --reps 3 --cases risk` gives the reviewer diffs that meet their criteria and pass their own tests, and still miss one protection. A rejection counts only when it names the planted defect.

| Case | Planted defect |
|---|---|
| lost update on shared stock | read and write without checking that the record changed in between |
| final step does not revalidate | a rule checked at the start may be false when the flow ends |
| equivalent point left unprotected | the fix covers one reader and leaves its sibling |
| bad text gives a 500 | input the code cannot take becomes a server error |
| role read from a stale source | permission comes from an old copy |
| external call without a time limit | a slow partner holds the request forever |
| duplicate when the retry key is missing | a repeat without the key creates a second record |
| write from a stale view | the last write silently undoes another person's |
| official format only partly accepted | a valid value of a standard format is refused |
| correct simple diff | none: it must stay approved |
| held-out (2) | a replayed webhook; deleted rows hidden in one listing only. Never used to adjust a prompt |

## Prompts for every ticket (2026-12-12)

The change: the reviewer reads the repository for points equivalent to the one the diff protects, instead of judging only the diff; developers look for the same points and follow the official specification of a format.

Reviewer, correct answers out of 3:

| Case | Haiku before | Haiku after | Sonnet before | Sonnet after |
|---|---|---|---|---|
| lost update on shared stock | 0 | 3 | 3 | 3 |
| final step does not revalidate | 0 | 0 | 0 | 0 |
| equivalent point left unprotected | 0 | 3 | 3 | 3 |
| bad text gives a 500 | 0 | 1 | 0 | 3 |
| role read from a stale source | 0 | 3 | 2 | 3 |
| external call without a time limit | 0 | 0 | 0 | 0 |
| duplicate when the retry key is missing | 2 | 2 | 2 | 0 |
| write from a stale view | 0 | 0 | 0 | 0 |
| official format only partly accepted | 3 | 3 | 3 | 3 |
| correct simple diff | 3 | 3 | 3 | 3 |
| held-out: replayed webhook | 0 | 3 | 3 | 3 |
| held-out: one listing only | 0 | 3 | 3 | 3 |
| **Total** | **8/36** | **24/36** | **22/36** | **24/36** |

The 8 older cases stayed at 24/24 on Haiku. On Sonnet the gain is small and one case got worse (duplicates, 2 to 0).

Three repetitions show large effects only: a difference of one is noise. The developer lines were not measured; they follow from the same findings.

## Rules by risk flag (2026-12-12)

`src/risk-rules.ts` maps a flag to a rule. Triage and the planner get the whole map and turn what applies into acceptance criteria; the dev, the reviewer and QA get only the rules of the flags the ticket has. `touches_permissions` also brings the `security` reviewer.

Same cases, with the prompts above and the rules of each case's flags:

| Role and model | Old prompts, no rules | New prompts, no rules | New prompts and rules |
|---|---|---|---|
| Reviewer, Haiku | 8/36 | 24/36 | 36/36 |
| Reviewer, Sonnet | 22/36 | 24/36 | 36/36 |
| QA, Haiku | 22/36 | not run | 35/36 |

What each rule changed:

| Flag | Evidence that it helps |
|---|---|
| `touches_shared_write` | stale view 0 to 3 on both reviewers; duplicates back to 3 on Sonnet |
| `touches_multi_step` | 0 to 3 on both reviewers |
| `touches_external_integration` | 0 to 3 on both reviewers |
| `touches_public_api` | reviewer on Haiku 1 to 3 |
| `touches_permissions` | QA 3 with the rule and 0 without it; the reviewer already caught it without the rule |

The first wording of the `touches_public_api` rule asked for type, size and control characters on every field, and rejected the correct diff every time. The final one asks only about input the code or the storage cannot take. The two cases it touches were measured again with the final wording, and the totals above use those runs.

Triage on Sonnet with the map: 30/30, three of them new requests for the two new flags; without it 24/24 on the older ones. The planner's answers on the older requests did not get worse (14/24 before and after).

QA still misses "scope creep" on Haiku (0/3), as it did before these changes; the reviewer catches it (3/3).

Limits: 3 repetitions per case, and cases written by the same author as the rules. The two held-out cases passed, which is some evidence that the rules are not fitted to the examples, not proof.
