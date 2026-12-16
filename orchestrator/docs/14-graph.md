# Graph: nodes, edges and the human gate

Commands, environment and per-repo config are in [11-reference.md](11-reference.md).

Upgrading past the discovery node: finish, `orch reject` or `orch clean` tickets paused before the upgrade (old checkpoints lack the discovery fields).

Risk flags carry rules: triage and the planner get the whole map, and the dev, reviewer and QA get the rules of the ticket's active flags (`src/risk-rules.ts`, measured in [20-risk-evals.md](20-risk-evals.md)). A dev that only commits adopted changes gets none.

Incident tickets go from triage straight to the planner and adopted trees straight to the dev, never through `discovery`.

A dev that runs out of turns on its first pass goes to `resplit`, which splits what is left into smaller tasks; a task it made that runs out again goes to the CEO ([04-planner.md](04-planner.md)).

With `specs` on, triage and the planner hand the ticket to `spec` instead of the dev, and `spec_doc` commits it after the dev's verified commit; `ceo_approval` gets a `spec` pause for a risky one ([23-delivery-specs.md](23-delivery-specs.md)). Adopted trees and incidents skip both.

Generated from `src/graph.ts`; regenerate with `buildGraph().getGraphAsync()` then `.drawMermaid()` (needs `TOKEN_BUDGET_TICKET` set).
`ceo_approval` is the only human gate: every merge, deploy, escalation and "no change needed" passes through it.
The pending payload (`orch status <id>`) carries `revisions` and `last_node`, plus the dev's `explanation` and `brief` even when verification failed, and `manual_criteria` (`criterion: reason`) for each acceptance criterion the dev marked `manual:` instead of linking a test.
A request that needs no code (a check or review) ends with the dev committing nothing and setting `no_change`; with a clean worktree and no commit the ticket asks the CEO instead of failing.

```mermaid
%%{init: {'flowchart': {'curve': 'linear'}}}%%
graph TD;
	__start__([<p>__start__</p>]):::first
	triage(triage)
	discovery(discovery)
	planner(planner)
	spec(spec)
	spec_doc(spec_doc)
	dev(dev)
	resplit(resplit)
	reviewer(reviewer)
	design(design)
	qa(qa)
	webcheck(webcheck)
	load(load)
	secrets(secrets)
	lessons(lessons)
	publish(publish)
	ceo_approval(ceo_approval)
	merge_pr(merge_pr)
	deploy(deploy)
	verify_deploy(verify_deploy)
	docs_pre(docs_pre)
	__end__([<p>__end__</p>]):::last
	__start__ --> triage;
	docs_pre --> secrets;
	lessons --> publish;
	spec_doc --> docs_pre;
	triage -.-> spec;
	triage -.-> dev;
	triage -.-> discovery;
	triage -.-> planner;
	triage -.-> ceo_approval;
	discovery -.-> planner;
	discovery -.-> ceo_approval;
	planner -.-> spec;
	planner -.-> dev;
	planner -.-> ceo_approval;
	spec -.-> dev;
	spec -.-> ceo_approval;
	dev -.-> spec_doc;
	dev -.-> resplit;
	dev -.-> ceo_approval;
	resplit -.-> dev;
	resplit -.-> ceo_approval;
	secrets -.-> reviewer;
	secrets -.-> dev;
	secrets -.-> ceo_approval;
	reviewer -.-> design;
	reviewer -.-> qa;
	reviewer -.-> dev;
	reviewer -.-> ceo_approval;
	design -.-> qa;
	design -.-> dev;
	design -.-> ceo_approval;
	qa -.-> webcheck;
	qa -.-> dev;
	qa -.-> ceo_approval;
	webcheck -.-> load;
	webcheck -.-> dev;
	webcheck -.-> ceo_approval;
	load -.-> lessons;
	load -.-> dev;
	load -.-> ceo_approval;
	publish -.-> ceo_approval;
	publish -.-> dev;
	ceo_approval -.-> triage;
	ceo_approval -.-> discovery;
	ceo_approval -.-> planner;
	ceo_approval -.-> spec;
	ceo_approval -.-> dev;
	ceo_approval -.-> resplit;
	ceo_approval -.-> secrets;
	ceo_approval -.-> reviewer;
	ceo_approval -.-> design;
	ceo_approval -.-> qa;
	ceo_approval -.-> webcheck;
	ceo_approval -.-> load;
	ceo_approval -.-> publish;
	ceo_approval -.-> deploy;
	ceo_approval -.-> merge_pr;
	ceo_approval -.-> __end__;
	merge_pr -.-> deploy;
	merge_pr -.-> dev;
	merge_pr -.-> ceo_approval;
	deploy -.-> verify_deploy;
	deploy -.-> ceo_approval;
	deploy -.-> __end__;
	verify_deploy -.-> ceo_approval;
	verify_deploy -.-> __end__;
	dev -.-> dev;
	classDef default fill:#f2f0ff,line-height:1.2;
	classDef first fill-opacity:0;
	classDef last fill:#bfb6fc;
```
