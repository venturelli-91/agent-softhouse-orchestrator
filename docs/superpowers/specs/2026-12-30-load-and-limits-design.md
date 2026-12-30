# Load and limits in the kickoff plan

## Problem

The kickoff plan lists components, trade-offs and failures, but never states the load it is designed for or what gives way first. The owner cannot check whether a part is needed.

## Decision

`Plan` gains `scale`: `peak`, `response_time`, `never`, `bottleneck`. The kickoff requires it from the model; the field stays optional so saved plans still parse. Code renders it as "Load and limits" in the PRD and in the architecture doc.

## Rejected

- A separate system design agent or graph node: one more model call for four lines the planner can answer.
- The same block for tickets on an existing repository that do not go through kickoff: out of scope here.

## Limits

No real-model run yet, so the quality of the answers is not measured. `eval:readiness` does not score this block.
