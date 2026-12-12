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
