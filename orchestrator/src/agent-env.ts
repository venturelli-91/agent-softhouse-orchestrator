// What a subprocess agent inherits: a whitelisted environment and a per-role git identity.
import { devNull } from "./git-safe.ts";
import { NodeFailure } from "./node-failure.ts";
import { shellName } from "./platform.ts";

// On Windows the shell of claude -p is PowerShell; on POSIX, Bash.
// Not NodeJS.ProcessEnv: a host repo (Next.js) augments it with a required NODE_ENV, which breaks the typecheck of callers that pass a plain object.
export type Env = Record<string, string | undefined>;

export const SHELL = shellName();

export type Role = "triage" | "discovery" | "planner" | "spec" | "dev" | "reviewer" | "design" | "qa" | "devops" | "knowledge" | "docs" | "lessons" | "owner";

export const ALLOWED_ENV = [
  "PATH", "PATHEXT", "SystemRoot", "windir", "COMSPEC", "USERPROFILE", "HOME", "HOMEDRIVE", "HOMEPATH",
  "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR", "LANG", "SystemDrive", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432",
  "CLAUDE_CODE_GIT_BASH_PATH",
];

// NODE_ENV is deliberately absent from the whitelist: the verification and the agent never inherit the operator's value.
// Whitelist: ANTHROPIC_*, tokens and any other variable stay out of the subprocess.
// Git gets a per-role identity (it becomes the verifiable author_id) and loses the credential helper.
export function minimalEnv(role: Role, src: Env = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of ALLOWED_ENV) if (src[k] !== undefined) env[k] = src[k];
  return {
    ...env,
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_COUNT: src.ORCH_AGENT_USER ? "4" : "3",
    GIT_CONFIG_KEY_0: "core.hooksPath",
    GIT_CONFIG_VALUE_0: devNull,
    GIT_CONFIG_KEY_1: "core.fsmonitor",
    GIT_CONFIG_VALUE_1: "false",
    GIT_CONFIG_KEY_2: "core.pager",
    GIT_CONFIG_VALUE_2: "cat",
    // The isolated user works on a checkout another user owns, which git refuses otherwise.
    ...(src.ORCH_AGENT_USER ? { GIT_CONFIG_KEY_3: "safe.directory", GIT_CONFIG_VALUE_3: "*" } : {}),
    GIT_EXTERNAL_DIFF: "",
    // The user npmrc is the credential risk and is nulled; the global npmrc is system-wide and benign, and setting
    // NPM_CONFIG_GLOBALCONFIG to the same null device makes npm error with "double-loading", so it stays unset.
    NPM_CONFIG_USERCONFIG: devNull,
    PIP_CONFIG_FILE: devNull,
    PYTHONDONTWRITEBYTECODE: "1",
    GIT_TERMINAL_PROMPT: "0",
    GIT_AUTHOR_NAME: `agent-${role}`,
    GIT_AUTHOR_EMAIL: `${role}@orchestrator.local`,
    GIT_COMMITTER_NAME: `agent-${role}`,
    GIT_COMMITTER_EMAIL: `${role}@orchestrator.local`,
  };
}

// MODEL, EFFORT, TURNS: <NAME>_<ROLE> overrides <NAME>_DEFAULT. Missing = failure (closed).
// `critical` (a P0 or incident ticket) prefers <NAME>_CRITICAL over <NAME>_DEFAULT: the strongest model handles critical work.
export function readEnv(name: "MODEL" | "EFFORT" | "TURNS", role: Role, src: Env = process.env, critical = false): string {
  const v = src[`${name}_${role.toUpperCase()}`] ?? (critical ? src[`${name}_CRITICAL`] : undefined) ?? src[`${name}_DEFAULT`];
  if (!v) throw new NodeFailure(`missing env: ${name}_${role.toUpperCase()} or ${name}_${critical ? "CRITICAL" : "DEFAULT"}`);
  return v;
}

// The dev's turn budget, told to the dev and used by the planner to size each task. Unset (tests) = not told.
export const devTurns = () => Number(process.env.TURNS_DEV ?? process.env.TURNS_DEFAULT) || undefined;
