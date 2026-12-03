// Defense inside each node: which tools each role gets, and what is allowed or denied.
import { type Role, SHELL } from "./agent-env.ts";
import { DEFAULT_TEST } from "./commands.ts";

const sh = (...patterns: string[]) => patterns.map((p) => `${SHELL}(${p})`);

const READ_ONLY = ["Read", "Grep", "Glob"];
// `**/` only covers the cwd; `//` anchors at the disk root (any drive), which is what protects the orchestrator's own .env.
// /proc holds the environment of the running process, where the key of a routed call lives.
const SECRETS = [
  "Read(**/.env*)", "Edit(**/.env*)", "Write(**/.env*)", "Read(//**/.env*)", "Read(//proc/**)",
  "Read(~/.ssh/**)", "Read(~/.claude/**)", "Read(~/.npmrc)", "Read(~/.git-credentials)", "Read(**/.git/config)",
];
// Git hooks, filters and fsmonitor run code: the dev must not write to them.
const GIT_INTERNALS = [
  "Write(**/node_modules/**)", "Edit(**/node_modules/**)", "Write(**/.git/**)", "Edit(**/.git/**)", "Write(**/.git)", "Edit(**/.git)",
  "Write(**/.gitattributes)", "Edit(**/.gitattributes)", "Write(**/.gitmodules)", "Edit(**/.gitmodules)",
];

// tools = built-in tools available; allow = auto-approved; deny = always denied.
// Bash with an allowlist is inherently weak: the real barrier is a worktree without .env + an env without credentials.
export const PERMISSIONS: Record<Role, { tools: string[]; allow: string[]; deny: string[] }> = {
  triage: { tools: READ_ONLY, allow: READ_ONLY, deny: SECRETS },
  discovery: { tools: READ_ONLY, allow: READ_ONLY, deny: SECRETS },
  planner: { tools: READ_ONLY, allow: READ_ONLY, deny: SECRETS },
  reviewer: { tools: READ_ONLY, allow: READ_ONLY, deny: SECRETS },
  design: { tools: READ_ONLY, allow: READ_ONLY, deny: SECRETS },
  qa: { tools: READ_ONLY, allow: READ_ONLY, deny: SECRETS },
  devops: { tools: READ_ONLY, allow: READ_ONLY, deny: SECRETS },
  knowledge: { tools: READ_ONLY, allow: READ_ONLY, deny: SECRETS },
  docs: { tools: READ_ONLY, allow: READ_ONLY, deny: SECRETS },
  dev: {
    tools: [...READ_ONLY, "Write", "Edit", SHELL],
    allow: [
      ...READ_ONLY, "Write(./**)", "Edit(./**)",
      ...sh("git add *", "git commit *", "git status*", "git diff*", "git log*"),
    ],
    deny: [
      ...SECRETS, ...GIT_INTERNALS,
      ...sh(
        "npm exec*", "npx*", "npm config*", "npm publish*", "npm pkg*", "git push*", "git log*--output*", "git diff*--output*",
        "git remote*", "git config*", "rm *", "Remove-Item*", "del *", "rmdir*",
      ),
    ],
  },
};

// `test` is the repo's own test command or commands (from .orchestrator.json); the dev may run exactly those.
// `base` is the ticket's base commit: the dev may squash its own commits back to it (to drop a secret from history), never past it.
// `confined` replaces the bare read tools, which are allowed on the whole disk, with a rule that Read, Grep and Glob all follow.
export function permissionArgs(role: Role, test: string | string[] = DEFAULT_TEST, base?: string, confined = false): string[] {
  const p = PERMISSIONS[role];
  const cmds = [test].flat();
  // The exact command, plus the command with arguments: a bare `npm test*` (no space) would also allow `npm testx`.
  const own = [...cmds, ...(cmds.some((c) => c.startsWith("npm")) ? ["npm run typecheck"] : [])].flatMap((c) => [`${SHELL}(${c})`, `${SHELL}(${c} *)`]);
  const allow = role === "dev" ? [...p.allow, ...own, ...(base ? [`${SHELL}(git reset --soft ${base})`] : [])] : p.allow;
  return [
    "--permission-mode", "dontAsk",
    "--tools", p.tools.join(","),
    "--allowedTools", ...(confined ? ["Read(./**)"] : allow),
    "--disallowedTools", ...p.deny,
  ];
}
