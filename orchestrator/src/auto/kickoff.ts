// Idea -> PRD, stories, decisions and an ordered backlog, in one agent call. The docs are rendered by code from that same answer.
import { z } from "zod";
import { context } from "../graph-kit.ts";
import { runAgent } from "../run-agent.ts";
import type { Idea } from "./idea.ts";
import { STACK_GUIDE, STACKS } from "./stacks.ts";

const line = z.string().min(3).max(1000);
export const Plan = z.object({
  name: z.string().regex(/^[a-z][a-z0-9-]{2,40}$/).describe("short kebab-case name for the repository"),
  stack: z.enum(STACKS).default("web").describe("base of a new project; ignored for an existing repository"),
  stack_why: z.string().max(1000).default("").describe("the technology and why it fits"),
  problem: line,
  success: z.string().max(1000).default("").describe("the value it brings and how the CEO will see that it worked"),
  users: line,
  scope_in: z.array(line).min(1).max(12),
  scope_out: z.array(line).max(12).default([]),
  constraints: z.array(line).max(10).default([]).describe("what every delivery must respect: rules, limits, technology, privacy"),
  stories: z.array(line).max(12).default([]),
  approaches: z.array(z.object({ name: line, advantage: line, cost: line, chosen: z.boolean() })).max(3).default([]).describe("the ways considered to build it; empty when only one makes sense"),
  decisions: z.array(z.object({ question: line, decision: line, why: line })).max(12).default([]),
  backlog: z.array(z.object({ title: z.string().min(3).max(120), request: line, criteria: z.array(line).min(1).max(8),
    failures: z.array(z.object({ when: line, then: line })).max(5).default([]).describe("what is most likely to go wrong for whoever uses this delivery, most likely first, and what must happen then") })).min(1).max(8),
});
export type Plan = z.infer<typeof Plan>;

// `talked`: the conversation with the owner. `alone`: they asked us to decide what is still open, and nobody reads the plan first.
export async function kickoff(idea: Idea, cwd: string, isNew: boolean, talked = "", alone = true): Promise<Plan> {
  const { output } = await runAgent({
    role: "planner",
    files: ["demand-analyst", "product-manager", "tech-lead"],
    cwd,
    schema: Plan,
    context: context(...[
      `CEO request: ${idea.text}`,
      isNew
        ? STACK_GUIDE
        : "The repository in the current folder already exists. Read it first. A small change is one backlog line.",
      talked,
      talked && "Every decision of theirs must be visible in it, in `constraints` or in the criteria, with nothing changed or left out. `decisions` holds only what you decided for them, each with its why.",
      alone
        ? "Nobody will answer questions now. Decide each open point yourself with the simplest choice that delivers the value asked, and record it in `decisions` with its why: the CEO reads them and may overturn one."
        : "The CEO will read this plan and approve or correct it.",
      "`backlog`: ordered lines, each a complete request one developer delivers in a small pull request, the most valuable first. At most 8; what does not fit goes to `scope_out`. " +
        "Plan nothing that needs a credential, a paid service or a hosting account: leave it in `scope_out` and say what the CEO has to provide.",
      "`failures` of each line: think of the person using it on a bad day (missing, repeated, late or malformed input; a service that is down; a stop in the middle; someone without permission) and keep the ones that fit this delivery. `then` is a behaviour a test can check. " +
        "Before you answer, check the plan: every item in scope has a delivery, every criterion can be checked by a test, and nothing contradicts the CEO.",
    ].filter((x) => !!x)),
  });
  return output;
}

const list = (items: string[], empty = "None.") => (items.length ? items.map((i) => `- ${i}`).join("\n") : empty);

const failuresOf = (l: Plan["backlog"][number]) => (l.failures ?? []).map((f) => `When ${f.when.replace(/^when /i, "")}: ${f.then}`);
export const requestOf = (l: Plan["backlog"][number]) => `${l.title}\n\n${l.request}\n\nDone when:\n${list([...l.criteria, ...failuresOf(l)])}`;

export const specMarkdown = (idea: Idea, p: Plan) =>
  `# Spec\n\n## Given: the idea, as written\n\n${idea.text.split("\n").map((l) => `> ${l}`).join("\n")}\n\n## Decided: problem\n\n${p.problem}\n\n## Value and how to see it\n\n${p.success || "Not stated."}\n\n## Users\n\n${p.users}\n\n` +
  `## In scope\n\n${list(p.scope_in)}\n\n## Out of scope\n\n${list(p.scope_out)}\n\n## Constraints\n\n${list(p.constraints ?? [])}\n\n## User stories\n\n${list(p.stories)}\n`;

const approachesOf = (p: Plan) => (p.approaches ?? []).map((a) => `- **${a.name}**${a.chosen ? " (chosen)" : ""}. For: ${a.advantage} Against: ${a.cost}`).join("\n");

export const decisionsMarkdown = (p: Plan) =>
  `# Decisions\n\nMade by the orchestrator. The owner confirms or overturns them.\n\n` +
  (p.approaches?.length ? `## Ways considered\n\n${approachesOf(p)}\n\n` : "") +
  (p.stack_why ? `## Technology\n\n${p.stack_why}\n\n` : "") +
  (p.decisions.map((d, i) => `## ${i + 1}. ${d.question}\n\n- **Decision:** ${d.decision}\n- **Why:** ${d.why}\n`).join("\n") || "None.\n");

export const backlogMarkdown = (p: Plan) =>
  `# Backlog\n\nIn order, one pull request each.\n\n${p.backlog.map((l, i) => `## ${i + 1}. ${l.title}\n\n${l.request}\n\nDone when:\n\n${list([...l.criteria, ...failuresOf(l)])}\n`).join("\n")}`;

// The PRD as the owner reads it on the issue.
export const planMarkdown = (p: Plan) =>
  [
    `# ${p.name}`,
    `**Problem:** ${p.problem}`,
    p.success && `**Value and how to see it:** ${p.success}`,
    `**Users:** ${p.users}`,
    p.stack_why && `**Technology:** ${p.stack_why}`,
    `## In scope\n\n${list(p.scope_in)}`,
    `## Out of scope\n\n${list(p.scope_out)}`,
    p.constraints?.length && `## Rules and limits\n\n${list(p.constraints)}`,
    p.approaches?.length && `## Ways considered\n\n${approachesOf(p)}`,
    p.decisions.length && `## Decided for you, please check\n\n${p.decisions.map((d) => `- ${d.question} **${d.decision}** ${d.why}`).join("\n")}`,
    `## Deliveries, in order\n\n${p.backlog.map((l, i) => `### ${i + 1}. ${l.title}\n\nDone when:\n${list(l.criteria)}${l.failures?.length ? `\n\nWhat can go wrong, and what will happen:\n${list(failuresOf(l))}` : ""}`).join("\n\n")}`,
  ].filter(Boolean).join("\n\n");
