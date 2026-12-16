import { z } from "zod";
import { SPECIALTIES, type Specialty } from "./specialties.ts";
import { briefingMarkdown, cap, Criterion, DiscoveryOutput, FlagsSchema, isCritical, ownerCriteria, summary, type T } from "./ticket.ts";
import { devTurns } from "./agent-env.ts";
import { RAN_OUT } from "./dev-node.ts";
import { context, escalate, guarded, log, sh, ticketData } from "./graph-kit.ts";
import { RISK_GUIDE } from "./risk-rules.ts";
import { runAgent } from "./run-agent.ts";

const TriageOutput = z.object({
  title: z.string(),
  priority: z.enum(["P0", "P1", "P2", "Bug"]),
  specialty: z.enum(SPECIALTIES),
  clear: z.boolean(),
  flags: FlagsSchema,
  criteria: z.array(Criterion),
  summary,
  split: z.array(z.string().max(300)).max(8).default([]),
});
const PlanOutput = TriageOutput.extend({ briefing: z.string().default(""), stories: z.array(z.string()).default([]) });

// The repo's own team: only its specialties are valid answers, and the model is told which ones.
const only = (t: T) => z.enum(t.specialties as [Specialty, ...Specialty[]]);
const teamNote = (t: T) => (t.specialties.length < SPECIALTIES.length ? [`Specialties available in this repo: ${t.specialties.join(", ")}.`] : []);

// Divide and conquer: one dev session handles one atomic task. Work that needs more is split into an ordered list of tasks
// that the dev runs one at a time in the same worktree, one commit and one verification each.
const MAX_TASKS = 8;
// One task = what one dev session finishes: read the code, write the failing test, make it pass, run the suite, commit.
const fits = () => {
  const turns = devTurns();
  return turns ? `Each task must fit one dev session of at most ${turns} turns, about one test and one route, table or screen each. ` : "";
};
export const splitRule = () =>
  "`split`: if the work needs more than one small commit (several layers, several routes or tables, or roughly more than 10 files), " +
  `break it into ordered atomic tasks, at most ${MAX_TASKS}, one line each, ` +
  "every one leaving the verification green and building on the previous; otherwise leave it empty. " +
  fits();
const tasksOf = (split: string[]) => (split.length > 1 ? split : []);

export const triage = guarded("triage", async (t) => {
  const { output, usage } = await runAgent({
    role: "triage",
    files: ["triage"],
    cwd: t.worktree,
    critical: isCritical(t),
    schema: TriageOutput.extend({ specialty: only(t) }),
    context: context(`CEO request: ${t.request}`, ...teamNote(t), RISK_GUIDE, splitRule()),
  });
  const { clear, summary, split, ...rest } = output;
  return {
    ...rest,
    tasks: tasksOf(split),
    task_done: 0,
    priority: t.incident ? ("P0" as const) : rest.priority,
    criteria: [...(clear ? rest.criteria : []), ...ownerCriteria(t.criteria)],
    summary: cap(summary),
    status: clear ? "dev" : "ambiguous",
    history: log(t, "triage", clear ? "clear" : "ambiguous", usage),
  };
});

// Finds out what the CEO needs before planning: at most two rounds of questions, then the open ones take their defaults.
export const discovery = guarded("discovery", async (t) => {
  const { output, usage } = await runAgent({
    role: "discovery",
    files: ["discovery"],
    cwd: t.worktree,
    critical: isCritical(t),
    schema: DiscoveryOutput,
    context: context(
      `CEO request: ${t.request}`,
      `Triage (unclear request): ${t.summary}`,
      ...t.discovery_answers.map((a, i) => `CEO answers (round ${i + 1}): ${a}`),
    ),
  });
  if (!output.ready && output.questions.length && t.discovery_round < 2)
    return { status: "discovery_questions", discovery_output: output, history: log(t, "discovery", "questions", usage) };
  return {
    status: "planned_input",
    discovery_output: output,
    briefing: briefingMarkdown(output.briefing, output.ready ? [] : output.questions),
    history: log(t, "discovery", output.ready ? "ready" : output.questions.length ? "defaults assumed" : "nothing to ask", usage),
  };
});

// The dev ran out of turns: the planner splits only what is left of the current task (the whole ticket if it had none),
// seeing what is already committed or written. Earlier and later tasks stay as they were.
export const resplit = guarded("resplit", async (t) => {
  const room = MAX_TASKS - Math.max(t.tasks.length - 1, 0);
  if (room < 2) return escalate(t, "resplit", `${RAN_OUT} and the ticket already has ${t.tasks.length} tasks: reply with a smaller scope or raise TURNS_DEV`);
  const current = t.tasks[t.task_done];
  const range = `${t.base}..HEAD`;
  const { output, usage } = await runAgent({
    role: "planner",
    files: ["tech-lead"],
    cwd: t.worktree,
    critical: isCritical(t),
    schema: z.object({ split: z.array(z.string().max(300)).min(2).max(room), summary }),
    context: context(
      ticketData(t),
      `The dev ran out of turns on ${current ? `task ${t.task_done + 1} of ${t.tasks.length}: ${current}` : "the whole ticket"}.`,
      `Commits so far:\n${sh(t.worktree, "log", "--format=%h %s", range) || "none"}\n${sh(t.worktree, "diff", "--stat", range)}`,
      `Uncommitted work left by the dev:\n${sh(t.worktree, "status", "--porcelain", "--untracked-files=all") || "none"}`,
      `\`split\`: what is still missing of ${current ? "that task" : "the ticket"}, never what is already done, as 2 to ${room} ordered atomic tasks, one line each, ` +
        `every one leaving the verification green and building on the previous; the last one completes it. ${fits()}`,
    ),
  });
  const tasks = current ? [...t.tasks.slice(0, t.task_done), ...output.split, ...t.tasks.slice(t.task_done + 1)] : output.split;
  return {
    tasks,
    split_tasks: [...t.split_tasks, ...output.split],
    status: "dev",
    history: log(t, "resplit", `split into ${output.split.length} smaller tasks`, usage),
  };
});

// demand-analyst -> product-manager -> tech-lead in a single agent turn (tokens: one context only).
// Without closed criteria there is no ticket: it escalates to the CEO, who can only abort it.
export const planner = guarded("planner", async (t) => {
  const { output, usage } = await runAgent({
    role: "planner",
    files: ["demand-analyst", "product-manager", "tech-lead"],
    cwd: t.worktree,
    critical: isCritical(t),
    schema: PlanOutput.extend({ specialty: only(t) }),
    context: context(
      `CEO request: ${t.request}`,
      `Triage: ${t.summary}`,
      ...(t.briefing ? [`Briefing:\n${t.briefing}`] : []),
      "Acceptance criteria must trace back to the briefing's success and scope.",
      ...teamNote(t),
      RISK_GUIDE,
      splitRule(),
    ),
  });
  const { clear, split, ...plan } = output;
  if (!clear || !plan.criteria.length) return { status: "ambiguous", summary: cap(plan.summary), history: log(t, "planner", "ambiguous", usage) };
  return {
    ...plan,
    criteria: [...plan.criteria, ...ownerCriteria(t.criteria)],
    briefing: t.briefing || plan.briefing,
    tasks: tasksOf(split),
    task_done: 0,
    priority: t.incident ? ("P0" as const) : plan.priority,
    summary: cap(plan.summary),
    status: "dev",
    history: log(t, "planner", "clear", usage),
  };
});
