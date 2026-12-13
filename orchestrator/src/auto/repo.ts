// Repositories of `orch auto`: clone an existing one, or create a new one from a fixed skeleton. No model here.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { minimalEnv } from "../agent-env.ts";
import { agentUser, asAgent, killAgent } from "../agent-user.ts";
import { devNull } from "../git-safe.ts";
import { safeGit, safeRemoteGit } from "../guardrails.ts";
import { isWindows } from "../platform.ts";
import type { Gh } from "./inbox.ts";
import type { Idea } from "./idea.ts";
import { backlogMarkdown, decisionsMarkdown, type Plan, specMarkdown } from "./kickoff.ts";

// The token with access to every app repo.
export const appGh: Gh = (...args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

export function exists(slug: string, gh: Gh = appGh): boolean {
  try {
    gh("repo", "view", slug, "--json", "name");
    return true;
  } catch (e) {
    // Only a clear "not found" means free: a network error must never lead to creating or overwriting anything.
    if (/could not resolve to a repository|not found/i.test(String((e as { stderr?: unknown }).stderr ?? e))) return false;
    throw e;
  }
}

// Every path must be one this run made: the agent user can write in the work folder and could leave a link there.
export function wipe(...paths: string[]) {
  killAgent();
  for (const p of paths) {
    if (agentUser()) execFileSync("sudo", ["-n", "rm", "-rf", "--", p]);
    else rmSync(p, { recursive: true, force: true, maxRetries: 5 });
  }
}

// A new clone for each delivery: nothing an earlier ticket left in .git (config, hooks, refs, worktrees) is trusted or kept.
export function freshClone(slug: string, dir: string) {
  wipe(dirname(dir));
  mkdirSync(dirname(dir), { recursive: true });
  if (agentUser() && realpathSync(dirname(dir)) !== dirname(dir)) throw new Error(`${dirname(dir)} is not where it should be`);
  execFileSync("git", ["-c", `core.hooksPath=${devNull}`, "clone", "-q", "--template=", `https://github.com/${slug}.git`, dir],
    { env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1" }, stdio: "pipe" });
}

export const CI = `name: ci
on:
  push:
    branches: [main]
  pull_request:
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-node@v6
        with:
          node-version: 24
          cache: npm
      - run: npm ci --ignore-scripts --no-audit --no-fund
      - run: npm test
      - run: npm run lint
      - run: npm run build
`;
const TEST = `import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

test("the app has a home page", () => {
  assert.ok(existsSync("src/app/page.tsx"));
});
`;
const DOCS = ["README.md", "docs/README.md", "docs/spec.md", "docs/decisions.md", "docs/backlog.md", "docs/architecture.md", "docs/testing.md"];
export const CONFIG = { test: ["npm test", "npm run lint", "npm run build"], install: true, merge: "auto", publisher: "github", project_docs: DOCS };

export function skeletonFiles(idea: Idea, p: Plan): Record<string, string> {
  return {
    "tests/home.test.ts": TEST,
    ".github/workflows/ci.yml": CI,
    ".orchestrator.json": `${JSON.stringify(CONFIG, null, 2)}\n`,
    "CLAUDE.md": `# ${p.name}\n\n- Read \`docs/README.md\` first; it maps every document.\n- Stack: Next.js (App Router), TypeScript, Tailwind, Biome. Tests use \`node:test\` in \`tests/\`; keep logic in plain \`.ts\` modules that a test can import.\n` +
      "- Docs change in the same pull request as the code, at most 150 lines per file.\n- Commits in English, one logical change each.\n",
    "README.md": `# ${p.name}\n\n${p.problem}\n\n## Run\n\n\`\`\`bash\nnpm ci\nnpm run dev\n\`\`\`\n\n## Check\n\n\`\`\`bash\nnpm test && npm run lint && npm run build\n\`\`\`\n\nDocumentation: [docs/README.md](docs/README.md).\n`,
    "docs/README.md": "# Docs map\n\n| Doc | Content | Audience |\n|---|---|---|\n| [spec.md](spec.md) | Idea, users, scope, stories | everyone |\n| [decisions.md](decisions.md) | What was decided and why | everyone |\n" +
      "| [backlog.md](backlog.md) | Ordered deliveries and their criteria | product |\n| [architecture.md](architecture.md) | Parts of the app and how they connect | engineering |\n| [testing.md](testing.md) | What is tested and how | engineering |\n",
    "docs/spec.md": specMarkdown(idea, p),
    "docs/decisions.md": decisionsMarkdown(p),
    "docs/backlog.md": backlogMarkdown(p),
    "docs/architecture.md": "# Architecture\n\nNext.js App Router application. Pages live in `src/app/`; logic that needs a test lives in plain modules under `src/`.\n\nNot deployed yet.\n",
    "docs/testing.md": "# Testing\n\n- `npm test`: `node:test` over `tests/**/*.test.ts`.\n- `npm run lint`: Biome.\n- `npm run build`: production build, type check included.\n\nCI runs the three on every pull request.\n",
  };
}

// npm packages run code here, so it goes through the isolated user like any agent command.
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

export const CREATE = "npx --yes create-next-app@16 app --ts --tailwind --biome --app --src-dir --use-npm --no-agents-md --yes --disable-git";

// The generator runs as the isolated user and may leave a file only it can write: replace the file instead of writing into it.
const put = (file: string, text: string) => {
  mkdirSync(dirname(file), { recursive: true });
  rmSync(file, { force: true });
  writeFileSync(file, text);
};

// Builds the first commit in `dir`, a path that does not exist. Nothing is on GitHub yet, so a failure here leaves no trace there.
export function scaffold(dir: string, idea: Idea, p: Plan) {
  const parent = dirname(dir);
  wipe(parent);
  mkdirSync(parent, { recursive: true });
  run(parent, CREATE.replace(" app ", ` ${dir.slice(parent.length + 1)} `));
  for (const [file, text] of Object.entries(skeletonFiles(idea, p))) put(join(dir, file), text);
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  put(join(dir, "package.json"), `${JSON.stringify({ ...pkg, name: p.name, scripts: { ...pkg.scripts, test: 'node --test "tests/**/*.test.ts"' } }, null, 2)}\n`);
  run(dir, "npm install --package-lock-only --ignore-scripts --no-audit --no-fund");
  run(dir, "npx biome check --write .");
  for (const c of CONFIG.test) run(dir, c);
  safeGit(dir, "init", "-q", "-b", "main");
  safeGit(dir, "add", "-A");
  safeGit(dir, "-c", "user.name=orchestrator", "-c", "user.email=orchestrator@users.noreply.github.com", "commit", "-q", "-m", "chore: app skeleton, CI and kickoff docs");
}

export function publishNew(slug: string, dir: string, visibility: Idea["visibility"], gh: Gh = appGh) {
  // REST, not `gh repo create`: it is the form documented to work with a fine-grained token.
  gh("api", "-X", "POST", "user/repos", "-f", `name=${slug.split("/")[1]}`, "-F", `private=${visibility !== "public"}`);
  process.env.ORCH_APP_SLUG = slug;
  safeGit(dir, "remote", "add", "origin", `https://github.com/${slug}.git`);
  safeRemoteGit(dir, "push", "-q", "-u", "origin", "main");
}

// Live = merging reaches users: anything we did not create, anything with a deploy configured, anything GitHub saw deployed.
export function isLive(slug: string, created: boolean, hasDeploy: boolean, gh: Gh = appGh): boolean {
  if (!created || hasDeploy) return true;
  try {
    return JSON.parse(gh("api", `repos/${slug}/deployments?per_page=1`)).length > 0;
  } catch {
    return true;
  }
}
