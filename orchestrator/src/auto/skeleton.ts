// The first commit of a new project: fixed files, the checks of its stack, CI and the kickoff docs. A model is called only for the stack `other`.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { minimalEnv } from "../agent-env.ts";
import { asAgent } from "../agent-user.ts";
import { safeCommand } from "../commands.ts";
import { protectedPaths, safeGit, secretPaths } from "../guardrails.ts";
import { isWindows } from "../platform.ts";
import { runAgent } from "../run-agent.ts";
import type { Idea } from "./idea.ts";
import { backlogMarkdown, decisionsMarkdown, type Plan, specMarkdown } from "./kickoff.ts";
import { wipe } from "./repo.ts";
import { ciFor, KNOWN, type Stack, UV_VERSION } from "./stacks.ts";

const DOCS = ["README.md", "docs/README.md", "docs/spec.md", "docs/decisions.md", "docs/backlog.md", "docs/architecture.md", "docs/testing.md"];
// The owner studies the notes in their own language; everything else in the repository is in English.
export const LESSONS_LANGUAGE = "pt-BR";
const settings = (s: Stack) => ({ test: s.test, install: s.install, merge: "auto", publisher: "github", project_docs: DOCS, lessons: LESSONS_LANGUAGE });

export function commonFiles(idea: Idea, p: Plan, s: Stack): Record<string, string> {
  return {
    ".github/workflows/ci.yml": ciFor(s),
    ".orchestrator.json": `${JSON.stringify(settings(s), null, 2)}\n`,
    "CLAUDE.md": `# ${p.name}\n\n- Read \`docs/README.md\` first; it maps every document.\n- Stack: ${s.about}\n` +
      "- Docs change in the same pull request as the code, at most 150 lines per file.\n- `lessons/` is written by the orchestrator: do not edit it.\n- Commits in English, one logical change each.\n",
    "README.md": `# ${p.name}\n\n${p.problem}\n\n## Run\n\n\`\`\`bash\n${s.run}\n\`\`\`\n\n## Check\n\n\`\`\`bash\n${s.test.join("\n")}\n\`\`\`\n\nDocumentation: [docs/README.md](docs/README.md).\n`,
    "docs/README.md": "# Docs map\n\n| Doc | Content | Audience |\n|---|---|---|\n| [spec.md](spec.md) | Idea, users, scope, stories | everyone |\n| [decisions.md](decisions.md) | What was decided and why | everyone |\n" +
      "| [backlog.md](backlog.md) | Ordered deliveries and their criteria | product |\n| [architecture.md](architecture.md) | Parts of the project and how they connect | engineering |\n| [testing.md](testing.md) | What is tested and how | engineering |\n" +
      "| `lessons/*.txt` | Study notes on the critical techniques used, created with the first one | learning |\n",
    "docs/spec.md": specMarkdown(idea, p),
    "docs/decisions.md": decisionsMarkdown(p),
    "docs/backlog.md": backlogMarkdown(p),
    "docs/architecture.md": `# Architecture\n\n${s.about}\n\nNot deployed yet.\n`,
    "docs/testing.md": `# Testing\n\n${s.testing}\n\nCI runs them on every pull request.\n`,
  };
}

const nodeTest = (body: string) => `import assert from "node:assert/strict";\n${body}`;
const FILES = {
  web: () => ({ "tests/home.test.ts": nodeTest('import { existsSync } from "node:fs";\nimport { test } from "node:test";\n\ntest("the app has a home page", () => {\n  assert.ok(existsSync("src/app/page.tsx"));\n});\n') }),
  node: (p: Plan) => ({
    ".gitignore": "node_modules/\n.env*\n*.log\n",
    "package.json": `${JSON.stringify({ name: p.name, version: "0.1.0", private: true, type: "module", engines: { node: ">=24" }, scripts: { start: "node src/index.ts", test: 'node --test "tests/**/*.test.ts"', lint: "biome check .", typecheck: "tsc" } }, null, 2)}\n`,
    "tsconfig.json": `${JSON.stringify({ compilerOptions: { target: "es2024", module: "nodenext", strict: true, noEmit: true, allowImportingTsExtensions: true, erasableSyntaxOnly: true, skipLibCheck: true, types: ["node"] }, include: ["src", "tests"] }, null, 2)}\n`,
    "src/index.ts": `export const name = "${p.name}";\n`,
    "tests/index.test.ts": nodeTest(`import { test } from "node:test";\nimport { name } from "../src/index.ts";\n\ntest("the project loads", () => {\n  assert.equal(name, "${p.name}");\n});\n`),
  }),
  python: (p: Plan) => ({
    ".gitignore": ".venv/\n__pycache__/\n.pytest_cache/\n.ruff_cache/\n.env*\n*.log\n",
    "pyproject.toml": `[project]\nname = "${p.name}"\nversion = "0.1.0"\nrequires-python = ">=3.12"\ndependencies = []\n\n[dependency-groups]\ndev = ["pytest>=8", "ruff>=0.9"]\n\n` +
      // Installed by `uv sync`, so `python -m app` (the README command) and the tests import the same code.
      `[build-system]\nrequires = ["uv_build>=${UV_VERSION},<0.14"]\nbuild-backend = "uv_build"\n\n[tool.uv.build-backend]\nmodule-name = "app"\n\n` +
      '[tool.pytest.ini_options]\ntestpaths = ["tests"]\n\n[tool.ruff]\nline-length = 120\n',
    "src/app/__init__.py": `NAME = "${p.name}"\n`,
    "src/app/__main__.py": 'from app import NAME\n\nif __name__ == "__main__":\n    print(NAME)\n',
    "tests/test_app.py": `from app import NAME\n\n\ndef test_the_project_loads():\n    assert NAME == "${p.name}"\n`,
  }),
};

// Package managers run other people's code here, so it goes through the isolated user like any agent command.
function run(cwd: string, line: string) {
  const [bin, ...args] = line.split(" ");
  const call = asAgent({ bin, args, env: { ...minimalEnv("dev"), NEXT_TELEMETRY_DISABLED: "1", CI: "1" } });
  try {
    execFileSync(call.bin, call.args, { cwd, env: call.env as NodeJS.ProcessEnv, stdio: "pipe", timeout: 600_000, shell: isWindows() });
  } catch (e) {
    const { stdout, stderr } = e as { stdout?: Buffer; stderr?: Buffer };
    throw new Error(`${line.slice(0, 60)} failed: ${`${stdout ?? ""}${stderr ?? ""}`.trim().slice(-1200) || (e as Error).message}`);
  }
}

// The generator runs as the isolated user and may leave a file only it can write: replace the file instead of writing into it.
const put = (dir: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    const file = join(dir, name);
    mkdirSync(dirname(file), { recursive: true });
    rmSync(file, { force: true });
    writeFileSync(file, text);
  }
};

const createNext = (name: string) => `npx --yes create-next-app@16 ${name} --ts --tailwind --biome --app --src-dir --use-npm --no-agents-md --yes --disable-git`;

function known(dir: string, p: Plan, stack: keyof typeof KNOWN) {
  if (stack === "web") {
    run(dirname(dir), createNext(dir.slice(dirname(dir).length + 1)));
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    put(dir, { "package.json": `${JSON.stringify({ ...pkg, name: p.name, scripts: { ...pkg.scripts, test: 'node --test "tests/**/*.test.ts"' } }, null, 2)}\n` });
  } else mkdirSync(dir, { recursive: true });
  put(dir, FILES[stack](p));
  if (stack === "web") run(dir, "npm install --package-lock-only --ignore-scripts --no-audit --no-fund");
  if (stack === "node") run(dir, "npm install --save-dev --ignore-scripts --no-audit --no-fund typescript @types/node @biomejs/biome");
}

const relative = z.string().regex(/^(?!.*(^|\/)\.\.?(\/|$))[\w.@-]+(\/[\w.@-]+)*$/, "path must be relative and plain")
  .refine((f) => !/^\.git(\/|$)/i.test(f) && !secretPaths([f]).length && !protectedPaths([f]).length, "path not allowed");
export const Custom = z.object({
  technology: z.string().min(2).max(80),
  files: z.array(z.object({ path: relative, content: z.string().max(20_000) })).min(2).max(15),
  prepare: z.array(safeCommand("prepare")).max(4).default([]).describe("commands that create lockfiles, run once before the first commit"),
  test: z.array(safeCommand("test")).min(1).max(4).describe("commands that must exit 0, in order; they run in CI and before every review, always on a fresh clone, so install the dependencies first when the test needs them"),
  run: z.string().min(2).max(300),
});
export type AskCustom = (p: Plan, idea: Idea, failure: string) => Promise<z.infer<typeof Custom>>;

const askCustom: AskCustom = async (p, idea, failure) => (await runAgent({
  role: "planner",
  files: ["tech-lead"],
  cwd: process.env.ORCH_WORK ?? process.cwd(),
  schema: Custom,
  context: [
    `Write the smallest skeleton of a new project, not its features. CEO request: ${idea.text}`,
    `Technology: ${p.stack_why}`,
    "Return: the manifest, a .gitignore (dependencies, build output, .env*), one source file and one real test that passes. No CI file, no README, no docs: the orchestrator writes them.",
    "It runs on Ubuntu 24.04, as a user without sudo or Docker. Already installed: Go, Java with Maven and Gradle, .NET, PHP with Composer, Ruby, C and C++ compilers with CMake, Node 24, Python 3 with uv. " +
      "Anything else must come through the project's own package manager. Commands are plain: no pipes, &&, quotes or variables. Nothing may need a credential or a hosted service.",
    failure && `Your previous skeleton failed. Fix it:\n${failure}`,
  ].filter(Boolean).join("\n\n"),
})).output;

// One retry: the error of the first try is usually a version or a missing lockfile.
async function custom(dir: string, p: Plan, idea: Idea, ask: AskCustom): Promise<Stack> {
  let failure = "";
  for (let n = 0; n < 2; n++) {
    const c = await ask(p, idea, failure);
    wipe(dir);
    mkdirSync(dir, { recursive: true });
    put(dir, Object.fromEntries(c.files.map((f) => [f.path, f.content])));
    try {
      for (const line of c.prepare) run(dir, line);
      safeGit(dir, "init", "-q", "-b", "main");
      safeGit(dir, "add", "-A");
      // As in a fresh clone: what is ignored is not there, and a check that edits a committed file would void every verification.
      safeGit(dir, "clean", "-fdXq");
      for (const line of c.test) run(dir, line);
      const edited = safeGit(dir, "diff", "--name-only").trim();
      if (edited) throw new Error(`the test commands change committed files: ${edited}`);
      const testing = c.test.map((t) => `- \`${t}\``).join("\n");
      return { use: "", about: `${c.technology}. Follow the layout already in the repository.`, setup: [], test: c.test, install: false, run: c.run, testing };
    } catch (e) {
      failure = (e as Error).message;
    }
  }
  throw new Error(`the skeleton for this technology did not pass its own tests: ${failure}`);
}

// Builds the first commit in `dir`, a path that does not exist. Nothing is on GitHub yet, so a failure here leaves no trace there.
export async function scaffold(dir: string, idea: Idea, p: Plan, ask: AskCustom = askCustom) {
  wipe(dirname(dir));
  mkdirSync(dirname(dir), { recursive: true });
  const stack = p.stack === "other" ? await custom(dir, p, idea, ask) : KNOWN[p.stack];
  if (p.stack !== "other") known(dir, p, p.stack);
  put(dir, commonFiles(idea, p, stack));
  if (p.stack === "web" || p.stack === "node") run(dir, "npx biome check --write .");
  for (const c of stack.test) run(dir, c);
  safeGit(dir, "init", "-q", "-b", "main");
  safeGit(dir, "add", "-A");
  safeGit(dir, "-c", "user.name=orchestrator", "-c", "user.email=orchestrator@users.noreply.github.com", "commit", "-q", "-m", "chore: project skeleton, CI and kickoff docs");
}
