// Idea -> PRD, stories, decisions and an ordered backlog, in one agent call. The docs are rendered by code from that same answer.
import { z } from "zod";
import { context } from "../graph-kit.ts";
import { runAgent } from "../run-agent.ts";
import type { Idea } from "./idea.ts";
import { FlagsSchema } from "../ticket.ts";
import { mermaid, noCode, paged, slug } from "./docs-render.ts";
import { STACK_GUIDE, STACKS } from "./stacks.ts";

const line = z.string().min(3).max(1000);
const short = z.string().min(3).max(200);
const lines = (n: number) => z.array(line).max(n).default([]);
// A decision record: its title is the question in plain words and becomes the file name, so it never carries a code.
const Adr = z.object({
  title: short.describe("the question decided, in plain words; it is the heading and the file name, so never a code such as D2 or ADR-1"),
  context: line.describe("what forced the decision"),
  decision: line,
  why: line,
  alternatives: z.array(z.object({ option: line, pros: line, cons: line, why_not: line })).max(4).default([]),
  positive: lines(5),
  negative: lines(5),
  risks: lines(5),
});
const AiQuality = z.object({
  good: line.describe("what makes an answer of the model good or bad, so that two people would judge it the same way"),
  examples: z.array(z.object({ input: line, expected: line })).min(3).max(10).describe("they go into the repository: invented, or the CEO's rewritten so that nobody in them can be recognised; never their real text"),
  examples_from: line.describe("invented or rewritten, and which real ones the CEO adds in their local file"),
  min_score: z.number().int().min(1).max(100).describe("percentage of the examples that must be good"),
});
// What a demo never shows. A diff review cannot see something that was never built, so the plan answers each one.
const CHECKS = {
  secrets: "nothing secret is in what gets distributed (page, package, image, log)",
  irreversible: "an effect that cannot be undone (money, a send, a delete outside the app) is proved in a test mode first, and an event coming from outside is authenticated",
  data_change: "a change to data that already exists has a way back and is verified",
  costly_calls: "a costly or unpredictable call (AI model, paid API) can be switched off, has a limit, and answers from a real source",
  isolation: "one user or customer never reaches another's data, proved by a test",
} as const;
type Check = keyof typeof CHECKS;
const checks = Object.keys(CHECKS) as Check[];
const Answer = z.object({
  applies: z.boolean(),
  how: line.describe("when it applies, the behaviour a test can check; when not, why"),
  deliveries: z.array(z.number().int().min(1)).describe("numbers of the backlog lines that build that part; empty when it does not apply or that part stays in scope_out"),
});
// An object, not a list: the model cannot skip a check or answer one twice.
const Readiness = z.object(Object.fromEntries(checks.map((c) => [c, Answer])) as Record<Check, typeof Answer>);
// System design before the parts: the load, the limits and where it breaks first.
const Scale = z.object({
  peak: line.describe("how many people or requests at the busiest moment"),
  response_time: line.describe("how long whoever uses it can wait"),
  never: line.describe("what must never happen"),
  bottleneck: line.describe("what is likely to give way first at that peak, and why"),
});
export const BacklogLine = z.object({
    title: z.string().min(3).max(120), request: line, criteria: z.array(line).min(1).max(8),
    goal: z.string().max(1000).default(""),
    value: z.string().max(1000).default("").describe("what the owner gains when it ships"),
    depends_on: z.array(z.number().int().min(1)).max(7).default([]).describe("numbers of the earlier lines it needs"),
    scope_in: lines(8),
    scope_out: lines(8),
    risks: z.array(FlagsSchema.keyof()).max(10).default([]).describe("risk flags it really touches"),
    failures: z.array(z.object({ when: line, then: line })).max(5).default([]).describe("what is most likely to go wrong for whoever uses this delivery, most likely first, and what must happen then"),
    ai: AiQuality.optional().describe("only for a delivery whose result depends on the answer of an AI model"),
    holds: z.array(z.string()).default([]).describe("leave empty: written by code from `readiness`") });
export const Plan = z.object({
  name: z.string().regex(/^[a-z][a-z0-9-]{2,40}$/).describe("short kebab-case name for the repository"),
  stack: z.enum(STACKS).default("web").describe("base of a new project; ignored for an existing repository"),
  stack_why: z.string().max(1000).default("").describe("the technology and why it fits"),
  problem: line,
  success: z.string().max(1000).default("").describe("the value it brings and how the CEO will see that it worked"),
  users: line,
  scope_in: z.array(line).min(1),
  scope_out: z.array(line).max(12).default([]),
  constraints: z.array(line).max(10).default([]).describe("what every delivery must respect: rules, limits, technology, privacy"),
  stories: z.array(line).default([]),
  approaches: z.array(z.object({ name: line, advantage: line, cost: line, chosen: z.boolean() })).max(3).default([]).describe("the ways considered to build it; empty when only one makes sense"),
  requirements: z.array(z.object({ asked: line.describe("quoted from the idea or the conversation"), unclear: line, decision: line, why: line })).max(12).default([])
    .describe("each thing asked that was open to more than one reading, and how it was settled"),
  decisions: z.array(Adr).max(12).default([]),
  trade_offs: z.array(z.object({ choice: line, instead_of: line, why: line })).max(8).default([]),
  // Optional like `readiness`: saved plans lack it, `kickoff` requires it.
  scale: Scale.optional(),
  architecture: z.object({
    components: z.array(z.object({ name: short, responsibility: line })).min(1).max(12),
    flow: z.array(z.object({ from: short, to: short, what: short })).max(20).default([]).describe("the main flow, as pairs between component names"),
  }).optional(),
  // Optional so a plan saved before this field still parses; `kickoff` requires it from the model.
  readiness: Readiness.optional(),
  // As many lines as the scope needs: a small delivery leaves the model less to guess, so less to make up.
  backlog: z.array(BacklogLine).min(1),
});
export type Plan = z.infer<typeof Plan>;

// Every doc is rendered from these strings: a line break would break a list or a heading, and a title must not open with a code.
// The request is a body of text, so it keeps its paragraphs; a cut that leaves a title too short for the schema is not made.
// A line depends only on earlier lines: a number past it would render as an unknown delivery in the request.
const tidy = (p: Plan): Plan => {
  const flat: Plan = JSON.parse(JSON.stringify(p), (k, v) => {
    if (typeof v !== "string" || k === "request") return v;
    const flat = v.replace(/\s*[\r\n]+\s*/g, " ");
    if (k !== "title" && k !== "option") return flat;
    return noCode(flat);
  });
  // A delivery number past the backlog covers nothing, so it is not shown as covering.
  for (const c of checks) {
    const r = flat.readiness?.[c];
    if (r) r.deliveries = r.deliveries.filter((n) => n <= flat.backlog.length);
  }
  // A revised plan may copy the held lines it read into `criteria`: code owns them, so the copies go.
  const own = (all: string[]) => {
    const kept = all.filter((x) => !checks.some((c) => x.startsWith(`${CHECKS[c]}: `)));
    return kept.length ? kept : all;
  };
  const holds = (n: number) => checks.flatMap((c) => {
    const r = flat.readiness?.[c];
    return r?.applies && r.deliveries.includes(n) ? [`${CHECKS[c]}: ${r.how}`] : [];
  });
  return { ...flat, backlog: flat.backlog.map((l, i) => ({ ...l, criteria: own(l.criteria), depends_on: l.depends_on.filter((n) => n <= i), holds: flat.readiness ? holds(i + 1) : l.holds })) };
};

// A plan saved before the decision records: its question becomes the title, and parsing fills every newer field.
export const upgradePlan = (saved: Plan): Plan =>
  tidy(Plan.parse({
    ...saved,
    decisions: saved.decisions.map((d) => {
      const old = d as Partial<Plan["decisions"][number]> & { question?: string };
      return old.title ? d : { ...old, title: (old.question ?? "Decision").slice(0, 200), context: old.why };
    }),
  }));

// `talked`: the conversation with the owner. `alone`: they asked us to decide what is still open, and nobody reads the plan first.
export async function kickoff(idea: Idea, cwd: string, isNew: boolean, talked = "", alone = true): Promise<Plan> {
  const { output } = await runAgent({
    role: "planner",
    files: ["demand-analyst", "product-manager", "tech-lead"],
    cwd,
    schema: Plan.extend({ readiness: Readiness, scale: Scale }),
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
      "`backlog`: ordered lines, the most valuable first, as many as the scope needs; never leave scope out to keep the list short. " +
        "Each line is one user story, or a slice of one, that a developer delivers in a small pull request: one behaviour end to end, " +
        "about one route, table or screen with its tests, and at most 3 or 4 criteria. A story that needs more becomes several lines in order. " +
        "Plan nothing that needs a credential, a paid service or a hosting account: leave it in `scope_out` and say what the CEO has to provide.",
      "`readiness`: what has to hold before someone depends on this, though no demo shows it. Answer all of these, once each:\n" +
        Object.entries(CHECKS).map(([k, v]) => `- ${k}: ${v}`).join("\n") +
        "\nOne applies only when this product really has that part; do not add features to make it apply. When it applies, name in `deliveries` the ones that build that part: code adds `how` to their criteria. Plan a new delivery only when none builds it. What needs the CEO's account or credential stays in `scope_out`.",
      "`ai` of each line: fill it only when the product itself asks an AI model for something in that delivery. The delivery then carries its example set and a command that scores the real model, which the CEO runs with their own key; tests here use fake answers. Use the definition and the minimum the CEO gave. Their real examples stay out of the repository and of this plan.",
      "`requirements`: each thing the CEO asked that could be read more than one way, quoted, and how you settled it. `decisions`: one record per real choice, with the alternatives you weighed and why each lost, and what it costs later. " +
        "`trade_offs`: what was given up for what. `architecture`: the parts and the main flow between them, by the same names. Each backlog line also says its goal, the value for the CEO, the earlier lines it needs, its own scope in and out, and the risk flags it really touches.",
      "`scale`: settle it before `architecture`. A number the CEO did not give is written as an assumption, never as a fact. " +
        "Add a part to `architecture` only when the peak or one of these limits asks for it.",
      "`failures` of each line: think of the person using it on a bad day (missing, repeated, late or malformed input; a service that is down; a stop in the middle; someone without permission) and keep the ones that fit this delivery. `then` is a behaviour a test can check. " +
        "Before you answer, check the plan: every item in scope has a delivery, every criterion can be checked by a test, and nothing contradicts the CEO.",
    ].filter((x) => !!x)),
  });
  return tidy(output);
}

const list = (items: string[], empty = "None.") => (items.length ? items.map((i) => `- ${i}`).join("\n") : empty);

type Line = Plan["backlog"][number];
const failuresOf = (l: Line) => (l.failures ?? []).map((f) => `When ${f.when.replace(/^when /i, "")}: ${f.then}`);
// Written by code, so no plan with AI leaves without a way to measure it. No model key exists here: only the command is proved.
const aiCriteria = ({ ai }: Line) =>
  ai
    ? [
        "`evals/` holds the examples of this delivery as a data file, all invented or rewritten, with no personal data",
        "the CEO's real examples go in `evals/private/`, which git ignores: the command uses them too when they exist, and the README says how to add them",
        `one command, documented in the README, asks the real model for every example and shows the score and each example that failed; it exits with an error below ${ai.min_score}%`,
        `tests with fake answers prove that the command passes at ${ai.min_score}% and fails below it; no test calls the real model`,
        "without a model key the command says what is missing and shows no score",
      ]
    : [];
const doneWhen = (l: Line) => list([...l.criteria, ...(l.holds ?? []), ...failuresOf(l), ...aiCriteria(l)]);
// This text is committed. The planner is told to keep real people out of it; e-mails and long numbers (phone, CPF, card) are also cut by code.
const masked = (s: string) =>
  s.replace(/[^\s"<>@]+@[^\s"<>@]+\.\w+/g, "[e-mail]").replace(/\+?\d[\d .()/-]{8,}\d/g, (n) => (n.replace(/\D/g, "").length >= 10 ? "[number]" : n));
const aiMarkdown = ({ ai }: Line) =>
  ai ? masked(`\n\nQuality of the AI answers:\n- Good answer: ${ai.good}\n- Minimum: ${ai.min_score}% of the examples\n- Examples: ${ai.examples_from}\n${ai.examples.map((e) => `  - "${e.input}" -> ${e.expected}`).join("\n")}`) : "";
// Lines saved before these fields existed have none of them.
const framing = (l: Line, all: Line[]) =>
  [
    l.goal && `Goal: ${l.goal}`,
    l.value && `Value: ${l.value}`,
    l.depends_on?.length && `Depends on: ${l.depends_on.map((n) => `${n}. ${all[n - 1]?.title ?? "?"}`).join(", ")}`,
    l.scope_in?.length && `In scope:\n${list(l.scope_in)}`,
    l.scope_out?.length && `Out of scope:\n${list(l.scope_out)}`,
    l.risks?.length && `Risk flags: ${l.risks.join(", ")}`,
  ].filter(Boolean).join("\n\n");
const framed = (l: Line, all: Line[]) => (framing(l, all) ? `\n\n${framing(l, all)}` : "");
export const requestOf = (l: Line, all: Line[] = []) => `${l.title}\n\n${l.request}${framed(l, all)}${aiMarkdown(l)}\n\nDone when:\n${doneWhen(l)}`;

// An applicable check with no delivery is shown as such: its part is out of scope, or the plan forgot it.
export const readinessOf = (p: Plan) =>
  p.readiness
    ? list(checks.map((c) => {
        const { applies, how, deliveries } = p.readiness![c];
        const where = !applies ? "does not apply" : deliveries.length ? `delivery ${deliveries.join(", ")}` : "applies, in no delivery";
        return `${CHECKS[c]} (${where}): ${how}`;
      }))
    : "Not assessed.";

const specSections = (idea: Idea, p: Plan) => [
  `## Given: the idea, as written\n\n${idea.text.split("\n").map((l) => `> ${l}`).join("\n")}`,
  `## Decided: problem\n\n${p.problem}`,
  `## Value and how to see it\n\n${p.success || "Not stated."}`,
  `## Users\n\n${p.users}`,
  `## In scope\n\n${list(p.scope_in)}`,
  `## Out of scope\n\n${list(p.scope_out)}`,
  `## Constraints\n\n${list(p.constraints)}`,
  `## User stories\n\n${list(p.stories)}`,
  `## Before someone depends on it\n\n${readinessOf(p)}`,
];

const approachesOf = (p: Plan) => p.approaches.map((a) => `- **${a.name}**${a.chosen ? " (chosen)" : ""}. For: ${a.advantage} Against: ${a.cost}`).join("\n");

// Each record gets its own file, named after its title; a repeated title gets a number so none overwrites another.
const adrFiles = (p: Plan) => {
  const used = new Set<string>();
  return p.decisions.map((d) => {
    let name = slug(d.title);
    for (let n = 2; used.has(name); n++) name = `${slug(d.title)}-${n}`;
    used.add(name);
    return { d, file: `decisions/${name}.md` };
  });
};

const adrSections = (d: Plan["decisions"][number]) => [
  "Made by the orchestrator. The owner confirms or overturns it.",
  `## Context\n\n${d.context}`,
  `## Decision\n\n${d.decision}\n\n**Why:** ${d.why}`,
  `## Alternatives\n\n${d.alternatives.map((a) => `### ${a.option}\n\n- For: ${a.pros}\n- Against: ${a.cons}\n- Not chosen because: ${a.why_not}`).join("\n\n") || "None weighed."}`,
  `## Consequences\n\n**Positive**\n\n${list(d.positive)}\n\n**Negative**\n\n${list(d.negative)}\n\n**Risks**\n\n${list(d.risks)}`,
];

const requirementSections = (p: Plan) => [
  "What was asked, what was open, and how it was settled. The owner confirms or overturns each one.",
  `## Requirements\n\n${p.requirements.map((r) => `- **Asked:** ${r.asked}\n  - **Unclear:** ${r.unclear}\n  - **Decided:** ${r.decision}\n  - **Why:** ${r.why}`).join("\n") || "Nothing was open."}`,
  p.stack_why && `## Technology\n\n${p.stack_why}`,
  p.approaches.length && `## Ways considered\n\n${approachesOf(p)}`,
  `## Decision records\n\n${list(adrFiles(p).map(({ d, file }) => `[${d.title}](../${file})`))}`,
].filter((x): x is string => !!x);

const scaleOf = (p: Plan) =>
  p.scale && `## Load and limits\n\n${list([`Peak: ${p.scale.peak}`, `Response time: ${p.scale.response_time}`, `Must never happen: ${p.scale.never}`, `First bottleneck: ${p.scale.bottleneck}`])}`;

const architectureSections = (p: Plan, about: string) => {
  const a = p.architecture;
  return [
    about,
    scaleOf(p),
    a && `## Components\n\n${list(a.components.map((c) => `**${c.name}**: ${c.responsibility}`))}`,
    a?.flow.length && `## Main flow\n\n\`\`\`mermaid\n${mermaid(a.components.map((c) => c.name), a.flow)}\n\`\`\``,
    "Not deployed yet.",
  ].filter((x): x is string => !!x);
};

const backlogSections = (p: Plan) => [
  "In order, one pull request each.",
  ...p.backlog.map((l, i) => `## ${i + 1}. ${l.title}\n\n${l.request}${framed(l, p.backlog)}${aiMarkdown(l)}\n\nDone when:\n\n${doneWhen(l)}`),
];

const MAP: Record<string, string> = {
  "product/spec.md": "Idea, users, scope, stories",
  "product/requirements-decisions.md": "What was asked, what was open and how it was settled",
  "trade-offs.md": "What was given up, and for what",
  "architecture/overview.md": "Parts of the project and how they connect",
  "backlog.md": "Ordered deliveries and their criteria",
  "testing.md": "What is tested and how",
};

// Every kickoff document, keyed by its path in the repository, with `docs/README.md` mapping each file that exists.
export function kickoffDocs(idea: Idea, p: Plan, about: string, testing: string): Record<string, string> {
  const docs: Record<string, string> = {
    ...paged("product/spec.md", "Product spec", specSections(idea, p)),
    ...paged("product/requirements-decisions.md", "Requirements and decisions", requirementSections(p)),
    ...Object.assign({}, ...adrFiles(p).map(({ d, file }) => paged(file, d.title, adrSections(d)))),
    ...paged("trade-offs.md", "Trade-offs", [p.trade_offs.length ? list(p.trade_offs.map((t) => `**${t.choice}**, instead of ${t.instead_of}: ${t.why}`)) : "None recorded."]),
    ...paged("architecture/overview.md", "Architecture", architectureSections(p, about)),
    ...paged("backlog.md", "Backlog", backlogSections(p)),
    ...paged("testing.md", "Testing", [testing, "CI runs them on every pull request."]),
  };
  const about_ = (f: string) => MAP[f.replace(/-\d+\.md$/, ".md")] ?? `Decision: ${docs[f].split("\n")[0].slice(2)}`;
  const rows = Object.keys(docs).map((f) => `| [${f}](${f}) | ${about_(f)} |`);
  const map = paged("README.md", "Docs map", [
    `| Doc | Content |\n|---|---|\n${rows.join("\n")}\n| \`lessons/*.txt\` | Study notes on the critical techniques used, created with the first one |`,
  ]);
  return Object.fromEntries(Object.entries({ ...map, ...docs }).map(([f, text]) => [`docs/${f}`, text]));
}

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
    p.readiness && `## Before someone depends on it\n\n${readinessOf(p)}`,
    p.constraints?.length && `## Rules and limits\n\n${list(p.constraints)}`,
    p.approaches?.length && `## Ways considered\n\n${approachesOf(p)}`,
    p.requirements?.length && `## What was open, and how I read it\n\n${list(p.requirements.map((r) => `"${r.asked}": ${r.decision}. ${r.why}`))}`,
    p.decisions.length && `## Decided for you, please check\n\n${p.decisions.map((d) => `- ${d.title} **${d.decision}** ${d.why}${d.alternatives?.length ? ` Not: ${d.alternatives.map((a) => `${a.option} (${a.why_not})`).join("; ")}.` : ""}`).join("\n")}`,
    p.trade_offs?.length && `## Trade-offs\n\n${list(p.trade_offs.map((t) => `${t.choice}, instead of ${t.instead_of}: ${t.why}`))}`,
    scaleOf(p),
    p.architecture && `## Parts\n\n${list(p.architecture.components.map((c) => `**${c.name}**: ${c.responsibility}`))}`,
    `## Deliveries, in order\n\n${p.backlog.map((l, i) => `### ${i + 1}. ${l.title}${framed(l, p.backlog)}\n\nDone when:\n${list([...l.criteria, ...(l.holds ?? [])])}${l.failures?.length ? `\n\nWhat can go wrong, and what will happen:\n${list(failuresOf(l))}` : ""}${aiMarkdown(l)}`).join("\n\n")}`,
  ].filter(Boolean).join("\n\n");
