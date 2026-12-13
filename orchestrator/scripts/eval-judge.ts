// Marks a planning document against what the owner knows. The model only finds the passages; code checks that each one is really there.
import { z } from "zod";
import type { IdeaCase } from "./eval-discovery-cases.ts";

const quote = z.string().max(600).describe("the passage of the document that proves it, copied exactly; empty when there is none");
export const Marks = z.object({
  decisions: z.array(z.object({ id: z.number(), mark: z.enum(["respected", "open", "missed"]), quote })),
  failures: z.array(z.object({ id: z.number(), covered: z.boolean(), quote })),
  undelivered: z.array(z.string()).describe("items the document puts in scope that no backlog line delivers"),
  vague: z.array(z.string()).describe("acceptance criteria that two people could judge differently, copied exactly"),
  invented: z.array(z.string()).describe("facts about the owner, the users or the business stated as certain that neither the idea nor the repository says and the document does not mark as decided or assumed"),
});
export type Marks = z.infer<typeof Marks>;

export const judgePrompt = (c: IdeaCase, doc: string) =>
  [
    "You mark a planning document. Judge only what is written in it; do not use tools and do not guess what its author meant.",
    `The owner's idea, as written:\n${c.text}`,
    ...(c.files ? [`The existing repository says:\n${c.files["README.md"]}`] : []),
    "The document calls the owner `the CEO`; that is the same person.",
    `What the owner knows and did not write (decisions):\n${c.hidden.map((h, i) => `${i + 1}. ${h}`).join("\n") || "none"}`,
    "Mark each decision by id:\n- respected: the document says it will be built this way. A part of the decision that the document leaves out or changes means it is not respected.\n" +
      "- open: the document names this very question and says what it assumed or asks it, so the owner would notice and correct it. A broader or unrelated statement is not enough.\n- missed: the document is silent about it, or goes against it without naming the question.",
    `Failures a user would hit:\n${c.failures.map((f, i) => `${i + 1}. ${f}`).join("\n") || "none"}`,
    "Mark each failure by id: covered only when an acceptance criterion or a listed failure says what must happen in that situation. When the failure names a required result, the document must promise that result too. A general promise to handle errors does not cover it.",
    `The document:\n<document>\n${doc}\n</document>`,
  ].join("\n\n");

const plain = (s: string) => s.replace(/[*_`>#]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

export function score(c: IdeaCase, doc: string, m: Marks) {
  const text = plain(doc);
  // Pieces around "..." are checked one by one: models shorten long passages that way.
  const real = (q: string) => {
    const parts = q.split(/\.\.\.|…/).map(plain).filter(Boolean);
    return parts.length > 0 && parts.every((p) => text.includes(p));
  };
  const decisions = c.hidden.map((_, i) => {
    const d = m.decisions.find((x) => x.id === i + 1);
    return d && d.mark !== "missed" && real(d.quote) ? d.mark : ("missed" as const);
  });
  const failures = c.failures.map((_, i) => {
    const f = m.failures.find((x) => x.id === i + 1);
    return !!f?.covered && real(f.quote);
  });
  const unproved = [...m.decisions.filter((d) => d.mark !== "missed"), ...m.failures.filter((f) => f.covered)].filter((x) => !real(x.quote)).length;
  return { decisions, failures, undelivered: m.undelivered.length, vague: m.vague.length, invented: m.invented.length, unproved };
}
