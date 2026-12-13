// Repositories of `orch auto`: clone an existing one, publish a new one, "is it live?". The first commit is in skeleton.ts.
import { execFileSync } from "node:child_process";
import { mkdirSync, realpathSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { agentUser, killAgent } from "../agent-user.ts";
import { devNull } from "../git-safe.ts";
import { safeGit, safeRemoteGit } from "../guardrails.ts";
import type { Gh } from "./inbox.ts";
import type { Idea } from "./idea.ts";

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
