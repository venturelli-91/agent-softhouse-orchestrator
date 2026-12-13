// Study notes: after QA, one agent explains the critical techniques of the delivery and code renders them as lessons/*.txt on the same branch.
// Never blocks: a problem becomes a warning and the branch stays as QA approved it.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { scanCommits } from "./gitleaks.ts";
import { log, sh, ticketData } from "./graph-kit.ts";
import { secretPaths } from "./guardrails.ts";
import { LESSONS_DIR, lessonFiles } from "./lesson-files.ts";
import { runAgent, type Usage } from "./run-agent.ts";
import { stripControl } from "./ticket-store.ts";
import type { T } from "./ticket.ts";

const INDEX = "00-index.txt";
const WIDTH = 96;
const DIFF_SHOWN = 40_000;
const PREFIX = "lessons: ";

const text = (max: number) => z.string().min(10).max(max);
export const Lesson = z.object({
  file: z.string().regex(/^[a-z][a-z0-9-]{2,50}$/),
  title: z.string().min(3).max(90),
  what: text(700),
  how: text(1800),
  signs: z.array(z.object({ sign: text(300), guarantees: text(300) })).min(2).max(6),
  here: text(900),
  example: z.object({ situation: text(500), code: z.string().max(2500), explanation: text(900) }),
  why: text(900),
  alternatives: z.array(z.object({ option: z.string().min(2).max(90), advantage: text(300), cost: text(300), better_when: text(300) })).min(2).max(4),
  pitfalls: z.array(text(350)).min(1).max(5),
  interview: z.array(z.object({ question: text(250), answer: text(700) })).min(2).max(5),
});
export type Lesson = z.infer<typeof Lesson>;
const Output = z.object({ lessons: z.array(Lesson).max(2) });

const PT = {
  what: "O QUE É", how: "COMO FUNCIONA", signs: "COMO RECONHECER NO CÓDIGO", guarantees: "Garante", here: "NESTE PROJETO", example: "OUTRO EXEMPLO",
  why: "POR QUE ESTA ESCOLHA", alternatives: "ALTERNATIVAS E TRADE-OFFS", advantage: "Vantagem", cost: "Custo", better: "Melhor quando",
  pitfalls: "ERROS COMUNS", interview: "PERGUNTAS DE ENTREVISTA", q: "P", a: "R", index: "ÍNDICE DA APOSTILA",
};
const EN: typeof PT = {
  what: "WHAT IT IS", how: "HOW IT WORKS", signs: "HOW TO RECOGNIZE IT IN CODE", guarantees: "Guarantees", here: "IN THIS PROJECT", example: "ANOTHER EXAMPLE",
  why: "WHY THIS CHOICE", alternatives: "ALTERNATIVES AND TRADE-OFFS", advantage: "Advantage", cost: "Cost", better: "Better when",
  pitfalls: "COMMON MISTAKES", interview: "INTERVIEW QUESTIONS", q: "Q", a: "A", index: "INDEX",
};

// Plain text has no reflow in every reader, so lines are broken here. `hang` indents the lines after the first.
function wrap(s: string, first = "", hang = first): string {
  return s.split("\n").map(stripControl).filter(Boolean).flatMap((p, n) => {
    const out: string[] = [];
    let line = n ? hang : first;
    let empty = true;
    for (const w of p.split(/\s+/)) {
      if (!empty && line.length + 1 + w.length > WIDTH) {
        out.push(line);
        line = hang;
        empty = true;
      }
      line += empty ? w : ` ${w}`;
      empty = false;
    }
    return [...out, line];
  }).join("\n");
}
const code = (s: string) => s.replace(/\r\n/g, "\n").split("\n").map((l) => `    ${l.replace(/\t/g, "  ").replace(/[\u0000-\u001f\u007f-\u009f]/g, "")}`.trimEnd()).join("\n");

export function renderLesson(l: Lesson, language: string): string {
  const w = /^pt/i.test(language) ? PT : EN;
  const title = stripControl(l.title);
  const sections: [string, string][] = [
    [w.what, wrap(l.what)],
    [w.how, wrap(l.how)],
    [w.signs, l.signs.map((s) => `${wrap(s.sign, "- ", "  ")}\n${wrap(s.guarantees, `  ${w.guarantees}: `, "  ")}`).join("\n\n")],
    [w.here, wrap(l.here)],
    [w.example, [wrap(l.example.situation), l.example.code.trim() && code(l.example.code), wrap(l.example.explanation)].filter(Boolean).join("\n\n")],
    [w.why, wrap(l.why)],
    [w.alternatives, l.alternatives.map((a) => [wrap(a.option, "- ", "  "), wrap(a.advantage, `  ${w.advantage}: `, "  "), wrap(a.cost, `  ${w.cost}: `, "  "), wrap(a.better_when, `  ${w.better}: `, "  ")].join("\n")).join("\n\n")],
    [w.pitfalls, l.pitfalls.map((p) => wrap(p, "- ", "  ")).join("\n")],
    [w.interview, l.interview.map((i) => `${wrap(i.question, `${w.q}: `, "   ")}\n${wrap(i.answer, `${w.a}: `, "   ")}`).join("\n\n")],
  ];
  return `${title}\n${"=".repeat(title.length)}\n\n${sections.map(([h, b], i) => `${i + 1}. ${h}\n\n${b}`).join("\n\n\n")}\n`;
}

type Note = { file: string; title: string };
// Only regular files: a symlink planted there must not be read or written through.
function notes(dir: string): Note[] {
  if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
  return readdirSync(dir, { withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith(".txt") && f.name !== INDEX)
    .map((f) => ({ file: f.name, title: readFileSync(join(dir, f.name), "utf8").split("\n", 1)[0].trim().slice(0, 90) })).sort((a, b) => (a.file < b.file ? -1 : 1));
}

export async function lessonsNode(t: T): Promise<Partial<T>> {
  if (!t.lessons_in) return {};
  const keep = t.docs_warnings.filter((w) => !w.startsWith(PREFIX));
  const done = (warnings: string[], result: string, usage?: Usage): Partial<T> => ({
    docs_warnings: [...keep, ...warnings.map((w) => PREFIX + stripControl(w).slice(0, 200))],
    history: log(t, "lessons", result, usage),
  });
  const dir = join(t.worktree, LESSONS_DIR);
  const before = sh(t.worktree, "rev-parse", "HEAD");
  try {
    if (existsSync(dir) && !lstatSync(dir).isDirectory()) return done([`${LESSONS_DIR} is not a folder`], "skipped");
    const have = notes(dir);
    const diff = sh(t.worktree, "diff", "--no-ext-diff", "--no-textconv", t.base, "HEAD", "--", ".", `:(exclude)${LESSONS_DIR}`);
    const { output, usage } = await runAgent({
      role: "lessons",
      files: ["lessons"],
      cwd: t.worktree,
      schema: Output,
      context: [
        `Write every field except \`file\` in this language, accents included: ${t.lessons_in}.`,
        `CEO request: ${t.request}`,
        ticketData(t),
        `Notes that already exist in ${LESSONS_DIR}/:\n${have.map((n) => `- ${n.file}: ${n.title}`).join("\n") || "(none)"}`,
        `Diff of the delivery${diff.length > DIFF_SHOWN ? " (cut: read the files for the rest)" : ""}:\n${diff.slice(0, DIFF_SHOWN)}`,
      ].join("\n\n"),
    });
    // The path gate refuses names like `secret-rotation` at publish, which would stop the ticket.
    const ok = output.lessons.filter((l) => !secretPaths([`${LESSONS_DIR}/${l.file}.txt`]).length);
    const warnings = output.lessons.filter((l) => !ok.includes(l)).map((l) => `${l.file}: name refused`);
    if (!ok.length) return done(warnings, "nothing critical to teach", usage);
    mkdirSync(dir, { recursive: true });
    const write = (name: string, body: string) => {
      const file = join(dir, name);
      if (lstatSync(file, { throwIfNoEntry: false })?.isFile() === false) throw new Error(`${name} is not a regular file`);
      writeFileSync(file, body);
    };
    for (const l of ok) write(`${l.file}.txt`, renderLesson(l, t.lessons_in));
    const head = (/^pt/i.test(t.lessons_in) ? PT : EN).index;
    write(INDEX, `${head}\n${"=".repeat(head.length)}\n\n${notes(dir).map((n) => `- ${n.title}\n  ${n.file}`).join("\n")}\n`);
    sh(t.worktree, "add", "--", LESSONS_DIR);
    if (!sh(t.worktree, "diff", "--cached", "--name-only")) return done(warnings, "no change", usage);
    sh(t.worktree, "-c", "user.name=lessons", "-c", "user.email=lessons@orchestrator.local", "commit", "-q", "-m", `docs: add study notes on ${ok.map((l) => l.file).join(", ")}`);
    // The secret scan of the graph ran before this commit existed.
    const found = await scanCommits(t, before);
    if (found.length) throw new Error(`possible secret in the notes (${found.slice(0, 3).join(", ")}): not kept`);
    const mine = [INDEX, ...ok.map((l) => `${l.file}.txt`)].map((f) => `${LESSONS_DIR}/${f}@`);
    const lesson_files = [...t.lesson_files, ...lessonFiles(t.worktree).filter((k) => mine.some((m) => k.startsWith(m)))];
    return { ...done(warnings, `${ok.length} note(s): ${ok.map((l) => l.file).join(", ")}`, usage), lesson_files };
  } catch (e) {
    sh(t.worktree, "reset", "-q", "--hard", before);
    sh(t.worktree, "clean", "-fdq", "--", LESSONS_DIR);
    return done([e instanceof Error ? e.message : String(e)], "failed");
  }
}
