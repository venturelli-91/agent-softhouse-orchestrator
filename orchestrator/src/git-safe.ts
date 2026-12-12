// Host-side git over a repo an agent touched, and the integrity checks around it.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { agentUser, asAgent, guardRemote } from "./agent-user.ts";
import { devNullPath } from "./platform.ts";
// On Windows, os.devNull (a \\.\nul path) is not valid for git; use NUL.
export const devNull = devNullPath();

// Host-side git over a repo the agent touched: no fsmonitor, pager, system config or external diff, and no replace refs (they would show
// a clean diff for the commit that is really pushed).
export function safeGit(cwd: string, ...args: string[]): string {
  return agentUser() ? runIsolated(cwd, args) : run(cwd, {}, args);
}

// Agent-written code can rewrite a worktree's .git, so on the cloud runner local git runs as the agent user too, with no token in its environment.
function runIsolated(cwd: string, args: string[]): string {
  const git = ["-c", "safe.directory=*", "-c", "core.fsmonitor=false", "-c", "core.pager=cat", "-c", `core.hooksPath=${devNull}`, ...args];
  const env = { PATH: process.env.PATH, LANG: process.env.LANG, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: devNull, GIT_EXTERNAL_DIFF: "", GIT_TERMINAL_PROMPT: "0", GIT_NO_REPLACE_OBJECTS: "1" };
  const call = asAgent({ bin: "git", args: git, env });
  return execFileSync(call.bin, call.args, { cwd, env: call.env as NodeJS.ProcessEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }).trimEnd();
}

const run = (cwd: string, extraEnv: NodeJS.ProcessEnv, args: string[]) =>
  execFileSync("git", ["-c", "core.fsmonitor=false", "-c", "core.pager=cat", "-c", `core.hooksPath=${devNull}`, ...args], {
    cwd, env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_EXTERNAL_DIFF: "", GIT_TERMINAL_PROMPT: "0", GIT_NO_REPLACE_OBJECTS: "1", ...extraEnv }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024,
  }).trimEnd();

// Network git on the main checkout: no hooks, and plain `ssh` (env wins over a core.sshCommand an agent could have written).
// Pair it with assertGitConfigUnchanged: the rest of .git/config is only trusted if it still matches the ticket's snapshot.
export const safeRemoteGit = (cwd: string, ...args: string[]): string => {
  guardRemote(cwd);
  return run(cwd, { GIT_SSH_COMMAND: "ssh", GIT_ALLOW_PROTOCOL: "file:https:ssh:git" }, ["-c", `core.hooksPath=${devNull}`, ...args]);
};

// The shared .git/config is writable from a ticket worktree; snapshot it before any agent runs.
export const gitConfigHash = (repo: string): string =>
  createHash("sha256").update(readFileSync(resolve(repo, safeGit(repo, "rev-parse", "--git-path", "config")))).digest("hex");

export function assertGitConfigUnchanged(repo: string, expected: string): void {
  if (expected && gitConfigHash(repo) !== expected) throw new Error(".git/config changed since the ticket started; review it, then re-run the ticket");
}

// The main checkout a ticket worktree was created from.
export const repoOf = (worktree: string): string => dirname(resolve(worktree, safeGit(worktree, "rev-parse", "--git-common-dir")));

// Active tickets = ticket/* worktrees of the target repo (state lives in git itself, no other database).
export function activeTickets(repo: string): number {
  return safeGit(repo, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("branch refs/heads/ticket/")).length;
}
