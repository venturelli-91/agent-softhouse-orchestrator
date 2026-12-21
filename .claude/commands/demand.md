---
description: Turns a CEO request into a briefing, PRD and technical tickets, stopping to ask when there is relevant ambiguity.
---

CEO demand: $ARGUMENTS

Run this chain, in order, using the Agent tool to invoke each subagent:

0. **Detect the case** yourself, before any subagent. If the repo has no product code
   (only `orchestrator/`, docs and config files), it is **greenfield**; otherwise it is
   **existing**. Say which one and pass the case to every step below.
0. Before anything else, invoke `Skill(skill: "grilling")`, then `superpowers:brainstorming` and `superpowers:writing-plans`, as `CLAUDE.md` requires ("Before anything: grill-me and superpowers"). Do not triage, plan or start a ticket until the CEO has confirmed the shared understanding.
1. **`demand-analyst`** — produce the Briefing (template in the agent's file). If the
   goal, affected user or acceptance criteria cannot be filled in with confidence, stop
   here and ask the CEO before continuing (do not proceed on assumptions).
2. **`product-manager`** — from the approved briefing, produce PRD + stories +
   acceptance criteria + prioritized backlog. If any "pending decision" in the briefing
   blocks the scope, stop and escalate to the CEO.
3. **`tech-lead`** — from the PRD, produce architecture + small technical tickets (max.
   5 active at a time), each already routed to the right agent by the `CLAUDE.md` table,
   or by the agents in `.claude/agents/` when there is none; when the project's own
   `CLAUDE.md` sets other limits or routing, it wins. Ask it for
   the kickoff deliverables too, written to the repo:
   - **Blocks** in `docs/architecture/`: group what moves together (one reason to change
     per block); say who depends on whom and through which interface (a block depends on
     another block's interface, never on its internals); one Mermaid diagram. Existing
     repo: describe the blocks that are there, not the ones it should have.
   - **Reference implementations**, a section of `docs/code-standards.md`: for each
     pattern the project uses (endpoint, component, test, migration, job...), one real
     file path the dev copies from. Every path must exist in the repo; when a pattern
     has no example, write "none found" instead of a path. Greenfield: leave the section
     for the skeleton ticket to fill.
   - **One ADR per structural choice** in `docs/decisions/` (stack, hosting, database,
     auth): context, decision, consequences.
   - Greenfield only, **runtime/deploy shape** in `docs/architecture/`: where it runs, the
     deploy command, the health URL and the env var names (never values). A paid provider
     or a needed credential is a pending CEO decision, never an assumption.

   **CEO gate 1.** Present the blocks and the ADRs and stop until the CEO approves them.
   On rejection, redo step 3 with the CEO's notes; never write the backlog on an
   architecture the CEO has not approved.

   After gate 1, `tech-lead` writes the **backlog** in `docs/backlog.md`: an ordered list
   where each line is one ready `orch run "<request>"`, with its acceptance criteria and
   the block it touches. A line is one user story or a slice of one, with as many lines as the
   scope needs; the graph splits each into as many small tasks as it needs. Greenfield line 1 is the **walking skeleton**, the
   only line that runs through `/ticket` (`orch run` refuses a repo whose tests do not
   pass yet): scaffold with its lockfile, one passing test, a health endpoint, the deploy
   config, the `test` command (and `install` when the stack needs it) in
   `.orchestrator.json`, and the commands that build and serve it in production mode with
   its local URL (noted in `docs/architecture/` for the `prodsim` stage).

   **CEO gate 2.** Present the backlog and stop until the CEO approves it.
4. **`knowledge-manager`** — create or update the project's mandatory docs from steps
   1–3 (`DOCUMENTATION.md`): docs map, spec, architecture, decisions, trade-offs, design,
   tests plan, code standards, checklist, backlog, non-technical and technical
   communication, AI usage, AI errors and STAR stories. Max. 150 lines per file. It
   never changes a backlog line the CEO approved at gate 2; a needed change goes back to
   the CEO. Greenfield or existing, it also adds one line near the top of the project's
   `CLAUDE.md` (created when there is none) pointing to `docs/architecture/` and
   `docs/code-standards.md`: that line is how the `orch` dev finds them. When an
   uncommitted `.claude/CLAUDE.md` exists, `orch` reads that file instead, so the line
   goes there too.

At the end, present to the CEO:
- the briefing,
- the summarized PRD,
- the list of ready technical tickets, each with the responsible agent indicated,
- the docs created or updated,
- any pending decision that still needs approval before running `/ticket`,
- the `project_docs` list for `.orchestrator.json`: every file of the docs map, up to 30;
  over 30, leave out finished or frozen docs and say which,
- the commands to execute the backlog with `orch`, in this order:
  1. `git init` and a first commit, when the repo has none;
  2. `orch setup <repo>` (or `orch init` if `orchestrator/` is already there), when
     `.orchestrator.json` is missing;
  3. in every case, the `project_docs` list pasted into `.orchestrator.json`, then a
     commit of everything the kickoff wrote: `docs/`, `CLAUDE.md`, `.orchestrator.json`
     and `orchestrator/` when new. Tickets branch from the last commit, so the dev does
     not see an uncommitted doc, and `orch run` does not warn about untracked files;
  4. greenfield only: `/ticket "<line 1>"`, merged by the CEO before line 2;
  5. `orch demand new "<idea>"` and one `orch demand ask <id> "<question>" --owner CEO`
     per pending decision;
  6. for each remaining backlog line, in order and one at a time,
     `orch run --demand <id> "<line>"`.

Do not implement anything at this stage — the goal is to leave with tickets ready for
`/ticket <id-or-description>` or `orch run`.
