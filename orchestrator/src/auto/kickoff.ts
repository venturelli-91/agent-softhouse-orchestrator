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
  users: line,
  scope_in: z.array(line).min(1).max(12),
  scope_out: z.array(line).max(12).default([]),
  stories: z.array(line).max(12).default([]),
  decisions: z.array(z.object({ question: line, decision: line, why: line })).max(12).default([]),
  backlog: z.array(z.object({ title: z.string().min(3).max(120), request: line, criteria: z.array(line).min(1).max(8) })).min(1).max(8),
});
export type Plan = z.infer<typeof Plan>;

export async function kickoff(idea: Idea, cwd: string, isNew: boolean): Promise<Plan> {
  const { output } = await runAgent({
    role: "planner",
    files: ["demand-analyst", "product-manager", "tech-lead"],
    cwd,
    schema: Plan,
    context: context(
      `CEO request: ${idea.text}`,
      isNew
        ? STACK_GUIDE
        : "The repository in the current folder already exists. Read it first. A small change is one backlog line.",
      "Nobody will answer questions now. Decide each open point yourself with the simplest choice that delivers the value asked, and record it in `decisions` with its why: the CEO reads them and may overturn one.",
      "`backlog`: ordered lines, each a complete request one developer delivers in a small pull request, the most valuable first. At most 8; what does not fit goes to `scope_out`. " +
        "Plan nothing that needs a credential, a paid service or a hosting account: leave it in `scope_out` and say what the CEO has to provide.",
    ),
  });
  return output;
}

const list = (items: string[], empty = "None.") => (items.length ? items.map((i) => `- ${i}`).join("\n") : empty);

export const requestOf = (l: Plan["backlog"][number]) => `${l.title}\n\n${l.request}\n\nDone when:\n${list(l.criteria)}`;

export const specMarkdown = (idea: Idea, p: Plan) =>
  `# Spec\n\n## Given: the idea, as written\n\n${idea.text.split("\n").map((l) => `> ${l}`).join("\n")}\n\n## Decided: problem\n\n${p.problem}\n\n## Users\n\n${p.users}\n\n` +
  `## In scope\n\n${list(p.scope_in)}\n\n## Out of scope\n\n${list(p.scope_out)}\n\n## User stories\n\n${list(p.stories)}\n`;

export const decisionsMarkdown = (p: Plan) =>
  `# Decisions\n\nMade by the orchestrator while nobody was there to ask. The owner confirms or overturns them.\n\n` +
  (p.stack_why ? `## Technology\n\n${p.stack_why}\n\n` : "") +
  (p.decisions.map((d, i) => `## ${i + 1}. ${d.question}\n\n- **Decision:** ${d.decision}\n- **Why:** ${d.why}\n`).join("\n") || "None.\n");

export const backlogMarkdown = (p: Plan) =>
  `# Backlog\n\nIn order, one pull request each.\n\n${p.backlog.map((l, i) => `## ${i + 1}. ${l.title}\n\n${l.request}\n\nDone when:\n\n${list(l.criteria)}\n`).join("\n")}`;
