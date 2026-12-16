// The conversation before anything is built: rounds of questions on the issue, then a PRD the owner approves. Nothing exists on GitHub until then.
// Each run of `orch auto` takes one step and saves where it stopped; the owner's answers arrive in a later run.
import { z } from "zod";
import { runAgent } from "../run-agent.ts";
import type { Idea } from "./idea.ts";
import type { Said } from "./inbox.ts";
import { type Plan, kickoff, planMarkdown, upgradePlan } from "./kickoff.ts";
import { ownerAnswer } from "./policy.ts";

export const MAX_ROUNDS = 3;
const text = z.string().min(3).max(1200);
export const Round = z.object({
  understood: text.describe("what the CEO wants, for whom and why, in a few lines, so they can correct it"),
  questions: z.array(z.object({ question: text, why: text.describe("what the answer changes"), default: text.describe("the answer you recommend") })).max(5),
  ready: z.boolean().describe("nothing still open would change what gets built"),
});
export type Round = z.infer<typeof Round>;

export type Talk = {
  talking: true;
  idea: Idea;
  log: string[]; // what was asked and answered, in order; the next call reads all of it
  rounds: number;
  open: Round["questions"]; // asked and not answered yet
  plan?: Plan; // shown to the owner, waiting for their ok
  seen: string; // date of the last owner comment already used
};
export type TalkDeps = {
  say(text: string): void;
  save(t: Talk): void;
  ask(t: Talk): Promise<Round>;
  plan(t: Talk, alone: boolean): Promise<Plan>;
  translate(markdown: string, idea: Idea): Promise<string>;
};
export type Talked = { do: "wait" } | { do: "cancel" } | { do: "build"; plan: Plan; idea: Idea; approved: boolean };

// "decide por mim" in the idea or in a comment: no questions and no approval.
const ALONE = /(?<!n[ãa]o )\bdecid[ae] (tudo )?por mim\b/i;
export const alone = (s: string) => ALONE.test(s);

const asked = (qs: Round["questions"]) => qs.map((q, i) => `${i + 1}. ${q.question} (recommended: ${q.default})`).join("\n");

const questionsComment = (r: Round, n: number) =>
  [
    `**O que entendi** (corrija se algo estiver errado)\n\n${r.understood}`,
    `**Perguntas, rodada ${n} de até ${MAX_ROUNDS}**`,
    ...r.questions.map((q, i) => `**${i + 1}. ${q.question}**\n\nRecomendo: ${q.default}\n\nPor que importa: ${q.why}`),
    "Responda do seu jeito, citando o número quando ajudar. `ok` aceita todas as recomendações, e a pergunta que você não responder fica com a recomendada. " +
      "`decide por mim` encerra as perguntas e começa já. `cancelar` desiste da ideia.",
  ].join("\n\n");

const planComment = (body: string) =>
  `${body}\n\n---\n\n**Nada foi criado ainda.** Responda \`ok\` para eu começar, escreva o que mudar, ou \`cancelar\` para desistir.`;

// A plan has no cap on deliveries, but a comment and a translation do: it goes in parts cut at headings, each under PART_CHARS.
// ponytail: a single section past the limit is cut at line breaks; no plan section is near that today.
const PART_CHARS = 20_000;
export const planParts = (markdown: string, max = PART_CHARS): string[] => {
  const parts: string[] = [];
  let cur = "";
  for (const line of markdown.split("\n")) {
    if (cur && cur.length + line.length + 1 > max && (/^#{1,3} /.test(line) || cur.length > max)) {
      parts.push(cur.trimEnd());
      cur = "";
    }
    cur += `${line}\n`;
  }
  return [...parts, cur.trimEnd()].filter(Boolean);
};

export async function discuss(idea: Idea, known: Talk | null, said: Said, d: TalkDeps): Promise<Talked> {
  const t: Talk = known ? structuredClone(known) : { talking: true, idea, log: [], rounds: 0, open: [], seen: said.at };
  if (t.plan) t.plan = upgradePlan(t.plan);
  let free = alone(t.idea.text);
  if (known) {
    // `note` was written before our last comment: it adds to the conversation and never counts as the answer to it.
    if (!said.answer && !said.note) return { do: "wait" };
    const a = said.answer ? ownerAnswer(said.answer, "approval") : "";
    if (a === "abort") return { do: "cancel" };
    if (said.note) t.log.push(`The CEO added: ${said.note}`);
    if (t.plan && !said.note && (a === "approve" || alone(a))) return { do: "build", plan: t.plan, idea: t.idea, approved: true };
    free ||= alone(a);
    if (t.plan) {
      if (a && a !== "approve") t.log.push(`About the plan you showed, the CEO answered: ${a}`);
    } else if (a) {
      t.log.push(`You asked:\n${asked(t.open)}\n\nThe CEO answered: ${a === "approve" ? "yes to every recommended answer" : a}\nA question they did not answer keeps its recommended answer.`);
      t.open = [];
    } else {
      // Still waiting for the answers: keep what they added and ask nothing new.
      t.seen = said.noteAt;
      d.save(t);
      return { do: "wait" };
    }
    t.seen = said.answer ? said.at : said.noteAt;
  }

  if (!free && !t.plan && t.rounds < MAX_ROUNDS) {
    const r = await d.ask(t);
    if (!r.ready && r.questions.length) {
      t.rounds++;
      t.open = r.questions;
      // Said before saved: if the comment fails, the next run starts this step again instead of waiting for an answer to nothing.
      d.say(questionsComment(r, t.rounds));
      d.save(t);
      return { do: "wait" };
    }
  }
  const plan = await d.plan(t, free);
  if (free) return { do: "build", plan, idea: t.idea, approved: false };
  t.plan = plan;
  const parts = planParts(planMarkdown(plan));
  for (const [i, part] of parts.entries()) {
    const body = (parts.length > 1 ? `**Plano, parte ${i + 1} de ${parts.length}**\n\n` : "") + (await d.translate(part, t.idea));
    d.say(i === parts.length - 1 ? planComment(body) : body);
  }
  d.save(t);
  return { do: "wait" };
}

export const conversation = (t: Talk) =>
  [
    t.log.length ? `The conversation so far, oldest first. What the CEO said wins over the first text, and the latest wins over the earlier:\n\n${t.log.join("\n\n")}` : "",
    t.plan ? `The plan you showed last. Change what the CEO asked and keep the rest:\n\n${planMarkdown(t.plan)}` : "",
  ].filter(Boolean).join("\n\n");

export const askRound = async (t: Talk, cwd: string, isNew: boolean): Promise<Round> =>
  (await runAgent({
    role: "discovery",
    files: ["discovery"],
    cwd,
    schema: Round,
    context: [
      `CEO request: ${t.idea.text}`,
      isNew ? "This is a new project: there is no repository to read." : "The repository in the current folder is the one to change. Read it before asking.",
      conversation(t),
      "This is a conversation in rounds, on an issue the CEO reads on a phone. Facts are yours to find; decisions are theirs.\n" +
        "- Ask now every question that can be answered now and would change what gets built, the most important first. One that depends on an open answer waits for the next round.\n" +
        "- The decisions people forget to say are business rules. Look for the ones this request leaves open: what counts and what does not, who may do or see what, limits and who approves beyond them, timing and notice, " +
        "corrections and repeats of the same data, where the result goes and who uses it, who keeps the content up to date, and what must happen when something fails or is in doubt. " +
        "These come before details of the solution. One you do not ask about goes into `understood` as an assumption they can correct, also when the assumption is that there is no such rule.\n" +
        "- When the product itself will ask an AI model for something, its quality is the CEO's decision: what makes an answer good or unacceptable, a few real examples with the answer they expect, and how many in ten must be good before they use it. " +
        "Recommend a definition and a minimum, and offer to start with invented examples. Say that real ones stay in a file on their computer, outside the repository, and ask them to leave out names and contacts in the answer.\n" +
        "- When what to build is settled and there is more than one sensible way to build it, ask which: two or three ways in one question, what each gives and costs, and the one you recommend.\n" +
        "- Word each question so that `ok` accepts your recommendation. Never ask again what was answered.\n" +
        "- `ready` is true, with no questions, when nothing open would change what gets built. A small and clear change is ready at once.\n" +
        "Write every field in the language of the CEO's request.",
      "Answer only in the structured format.",
    ].filter(Boolean).join("\n\n"),
  })).output;

export const makePlan = (t: Talk, cwd: string, isNew: boolean, free: boolean) => kickoff(t.idea, cwd, isNew, conversation(t), free);

const Translated = z.object({ markdown: z.string().min(20).max(30_000) });
// The documents are in English; the owner approves them in their own language. If the translation fails, they get the original.
export async function translatePlan(markdown: string, idea: Idea): Promise<string> {
  try {
    const { output } = await runAgent({
      role: "docs", files: [], cwd: process.env.ORCH_WORK ?? process.cwd(), schema: Translated,
      context: `Translate the document into the language of this request: "${idea.text.slice(0, 400)}". This is a message to the CEO, so it does not stay in English. Keep the meaning, the structure, the numbers and every item; add nothing and leave nothing out. ` +
        `If the request is in English, return the document as it is. Do not use tools.\n\n<document>\n${markdown}\n</document>`,
    });
    return output.markdown;
  } catch {
    return markdown;
  }
}
