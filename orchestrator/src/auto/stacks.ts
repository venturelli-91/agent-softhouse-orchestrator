// What a new project can start from. The planner picks one; each entry is a base that code can guarantee green.
// `other` is the way out for everything else: an agent proposes the files and they count only if their own tests pass.
export const STACKS = ["web", "node", "python", "other"] as const;
export type StackName = (typeof STACKS)[number];

export type Stack = {
  use: string; // when the planner picks it
  about: string; // one line for CLAUDE.md and the docs
  setup: string[]; // CI lines before the checks
  test: string[];
  install: boolean; // the graph runs `npm ci` in each worktree
  run: string;
  testing: string;
};

const NPM_CI = "npm ci --ignore-scripts --no-audit --no-fund";
export const UV_VERSION = "0.13.15";

export const KNOWN: Record<Exclude<StackName, "other">, Stack> = {
  web: {
    use: "an application people open in a browser: site, dashboard, internal tool, app with its own API",
    about: "Next.js (App Router), TypeScript, Tailwind, Biome. Pages live in `src/app/`. Tests use `node:test` in `tests/`; keep logic in plain `.ts` modules that a test can import.",
    setup: [NPM_CI], test: ["npm test", "npm run lint", "npm run build"], install: true, run: "npm ci\nnpm run dev",
    testing: "- `npm test`: `node:test` over `tests/**/*.test.ts`.\n- `npm run lint`: Biome.\n- `npm run build`: production build, type check included.",
  },
  node: {
    use: "TypeScript without a web page: automations, bots, command-line tools, APIs and webhooks, and n8n (workflows exported as JSON in `workflows/`, each with a test that checks its nodes and connections, and the import steps in the README)",
    about: "TypeScript run directly by Node 24 (no build), Biome. Code in `src/`, tests with `node:test` in `tests/`. Only erasable TypeScript syntax; imports carry the `.ts` extension.",
    setup: [NPM_CI], test: ["npm test", "npm run lint", "npm run typecheck"], install: true, run: "npm ci\nnpm start",
    testing: "- `npm test`: `node:test` over `tests/**/*.test.ts`.\n- `npm run lint`: Biome.\n- `npm run typecheck`: TypeScript.",
  },
  python: {
    use: "data engineering and everything Python is the usual choice for: pipelines, ETL, spreadsheets and files, databases and SQL, scraping, local automations, machine learning, data APIs",
    about: "Python 3.12+ managed by uv, pytest, ruff. Code in `src/`, tests in `tests/`. Add a library with `uv add <name>`. SQL and transformations are tested on small samples (SQLite or DuckDB), never on a hosted database.",
    setup: [`pipx install uv==${UV_VERSION}`], test: ["uv run pytest", "uv run ruff check"], install: false, run: "uv sync\nuv run python -m app",
    testing: "- `uv run pytest`: tests in `tests/`.\n- `uv run ruff check`: lint.",
  },
};

export const STACK_GUIDE =
  `This is a new project. Pick \`stack\`, the base it starts from:\n${Object.entries(KNOWN).map(([k, s]) => `- ${k}: ${s.use}`).join("\n")}\n` +
  "- other: only when none of these fits or the CEO names another technology (Go, Java, PHP, C#, Terraform...); say which one in `stack_why`.\n" +
  "A technology the CEO names wins. The repository will already have the skeleton of that stack, with one passing test and CI: do not plan its setup. " +
  "What runs on the CEO's own computer must also work on Windows, and the README must give the exact command. " +
  "Code that talks to a cloud or a hosted service reads its credentials from the environment, and its tests use fakes or small sample files.";

export const ciFor = (s: Pick<Stack, "setup" | "test">) => `name: ci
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
${s.setup.includes(NPM_CI) ? "      - uses: actions/setup-node@v6\n        with:\n          node-version: 24\n          cache: npm\n" : ""}${[...s.setup, ...s.test].map((c) => `      - run: ${c}\n`).join("")}`;
