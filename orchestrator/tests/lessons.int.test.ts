// Study notes: written after QA on the ticket's branch, never a reason to stop.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { git } from "../scripts/fixture.ts";
import { setScanRunner } from "../src/gitleaks.ts";
import { Lesson, renderLesson } from "../src/lessons.ts";
import { BRIEF, commit, defaults } from "./helpers/fakes.ts";
import { answer, knobs, paused, start } from "./helpers/graph-harness.ts";

const long = "palavra ".repeat(40).trim();
const note = (file = "idempotent-load", over: object = {}) => Lesson.parse({
  file, title: "Carga idempotente", what: long, how: long,
  signs: [{ sign: "A chave natural no insert", guarantees: "Repetir não duplica" }, { sign: "Uma transação só", guarantees: "Tudo ou nada" }],
  here: "src/load.py usa a chave do pedido", example: { situation: "Catraca de um estádio", code: "def f():\n\treturn 1", explanation: "O mesmo bilhete conta uma vez" },
  why: "A carga roda de novo depois de uma falha", alternatives: [1, 2].map((n) => ({ option: `Opção ${n}`, advantage: "mais simples", cost: "mais lenta", better_when: "poucos dados" })),
  pitfalls: ["Gerar a chave na hora"], interview: [{ question: "E se cair no meio?", answer: "A transação desfaz tudo" }, { question: "Por que não apagar?", answer: "Fica uma janela sem dados" }], ...over,
});
const warnings = (r: unknown) => (r as { docs_warnings: string[] }).docs_warnings.filter((w) => w.startsWith("lessons: "));
const wt = (r: unknown) => (r as { worktree: string }).worktree;
const ran = () => knobs.calls.filter((c) => c === "lessons").length;

test("a note has every section, wrapped prose and code kept as written", () => {
  const txt = renderLesson(note(), "pt-BR");
  for (const h of ["1. O QUE É", "3. COMO RECONHECER NO CÓDIGO", "5. OUTRO EXEMPLO", "7. ALTERNATIVAS E TRADE-OFFS", "9. PERGUNTAS DE ENTREVISTA"]) assert.ok(txt.includes(h), h);
  assert.ok(txt.split("\n").every((l) => l.length <= 96));
  assert.ok(txt.includes("    def f():\n      return 1"));
  assert.ok(renderLesson(note(), "en").includes("1. WHAT IT IS"));
});

test("without the setting no note is written and no model is called", async () => {
  const g = await start();
  assert.equal(paused(g.r)?.type, "approval");
  assert.equal(ran(), 0);
});

test("the notes and their index are committed after QA and belong to the approved commit", async () => {
  knobs.override.lessons = (req) => (assert.match(req.context, /pt-BR/), { lessons: [note()] });
  const g = await start("T-1", undefined, { lessons_in: "pt-BR" });
  assert.equal(paused(g.r)?.type, "approval");
  assert.deepEqual(warnings(g.r), []);
  assert.ok(knobs.calls.indexOf("lessons") > knobs.calls.indexOf("qa"));
  assert.equal(git(wt(g.r), "log", "-1", "--format=%s"), "docs: add study notes on idempotent-load");
  assert.equal((g.r as { approved_sha: string }).approved_sha, git(wt(g.r), "rev-parse", "HEAD"));
  assert.match(readFileSync(join(wt(g.r), "lessons", "00-index.txt"), "utf8"), /- Carga idempotente\n {2}idempotent-load\.txt/);
});

test("nothing critical writes nothing, and a failing agent or a secret in the text only warns", async () => {
  const quiet = await start("T-1", undefined, { lessons_in: "pt-BR" });
  assert.ok(!existsSync(join(wt(quiet.r), "lessons")));
  knobs.override.lessons = () => { throw new Error("boom"); };
  const broken = await start("T-2", undefined, { lessons_in: "pt-BR" });
  assert.equal(paused(broken.r)?.type, "approval");
  assert.deepEqual(warnings(broken.r), ["lessons: boom"]);
  knobs.override.lessons = () => ({ lessons: [note()] });
  // Only the scan of the notes' own commit finds something.
  setScanRunner(async (dir) => (existsSync(join(dir, "lessons")) ? ["lessons/idempotent-load.txt:3 (github-pat)"] : []));
  try {
    const leak = await start("T-3", undefined, { lessons_in: "pt-BR" });
    assert.equal(paused(leak.r)?.type, "approval");
    assert.match(warnings(leak.r)[0], /possible secret/);
    assert.ok(!existsSync(join(wt(leak.r), "lessons")));
  } finally {
    setScanRunner(async () => []);
  }
});

test("a name the path gate refuses is dropped instead of stopping the ticket at publish", async () => {
  knobs.override.lessons = () => ({ lessons: [note("secret-rotation")] });
  const g = await start("T-1", undefined, { lessons_in: "pt-BR" });
  assert.equal(paused(g.r)?.type, "approval");
  assert.deepEqual(warnings(g.r), ["lessons: secret-rotation: name refused"]);
});

test("when a ticket comes back, only the notes the graph wrote stay out of the reviewer's diff", async () => {
  const seen: string[] = [];
  const review = defaults.reviewer!;
  knobs.override.lessons = () => ({ lessons: [note()] });
  knobs.override.reviewer = (req) => (seen.push(req.context), review(req));
  const g = await start("T-1", undefined, { lessons_in: "pt-BR" });
  knobs.override.dev = (req) => (commit(req.cwd, "agent-dev", "lessons/smuggled.txt", "planted by the dev\n"), { summary: "ok", brief: BRIEF });
  const r = await answer(g, "change it");
  assert.equal(paused(r)?.type, "approval");
  assert.equal(seen.length, 2);
  assert.ok(seen[1].includes("planted by the dev"));
  assert.ok(!seen[1].includes("Carga idempotente"));
});
