// Optional DeepSeek routing of read-only roles, through its Anthropic-compatible endpoint. Off while DEEPSEEK_ROLES is empty.
import { realpathSync } from "node:fs";
import { delimiter, isAbsolute, relative } from "node:path";
import { type Env, type Role, SHELL } from "./agent-env.ts";
import { repoOf } from "./git-safe.ts";
import { NodeFailure } from "./node-failure.ts";
import { PERMISSIONS } from "./permissions.ts";
import type { Usage } from "./run-agent.ts";

export type DeepSeek = { model: string; env: Record<string, string>; cost: (u: Usage) => number };

const list = (v: string | undefined, sep: string) => (v ?? "").split(sep).map((s) => s.trim()).filter(Boolean);

// .native also expands Windows 8.3 names, so both sides of the comparison are spelled the same way.
function folder(path: string): string {
  if (!isAbsolute(path)) throw new NodeFailure(`DEEPSEEK_REPOS: ${path} is not an absolute path`);
  try {
    return realpathSync.native(path);
  } catch {
    throw new NodeFailure(`DEEPSEEK_REPOS: ${path} does not exist`);
  }
}

export function deepseekConfig(env: Env = process.env): (DeepSeek & { roles: string[]; repos: string[] }) | null {
  const roles = list(env.DEEPSEEK_ROLES, ",");
  if (!roles.length) return null;
  for (const r of roles) {
    if (!Object.hasOwn(PERMISSIONS, r)) throw new NodeFailure(`DEEPSEEK_ROLES: ${r} is not a role`);
    if (PERMISSIONS[r as Role].tools.includes(SHELL)) throw new NodeFailure(`DEEPSEEK_ROLES: ${r} has a shell and could read the key`);
    // The postmortem runs in the orchestrator's own folder, so its cwd does not say which repo the incident text came from.
    if (r === "knowledge") throw new NodeFailure("DEEPSEEK_ROLES: knowledge does not run inside the repo it writes about");
  }
  const need = (k: string) => env[k] || (() => { throw new NodeFailure(`missing env: ${k}`); })();
  const key = need("DEEPSEEK_API_KEY");
  const model = need("DEEPSEEK_MODEL");
  const price = need("DEEPSEEK_PRICE");
  if (!/^\d+(\.\d+)?(,\d+(\.\d+)?){2}$/.test(price)) throw new NodeFailure("DEEPSEEK_PRICE must be hit,miss,output in US$ per 1M tokens");
  const [hit, miss, out] = price.split(",").map(Number);
  return {
    roles, model,
    repos: list(env.DEEPSEEK_REPOS, delimiter).map(folder),
    // The CLI attaches any @path in the prompt, also outside the worktree and without a tool call; its auto memory may mention other projects.
    env: {
      ANTHROPIC_BASE_URL: "https://api.deepseek.com/anthropic", ANTHROPIC_AUTH_TOKEN: key,
      CLAUDE_CODE_DISABLE_ATTACHMENTS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    },
    cost: (u) => (u.cache_read * hit + (u.tokens_in + u.cache_create) * miss + u.tokens_out * out) / 1e6,
  };
}

// null = the call stays on the subscription. The code of a routed call goes to a third party, so any doubt about the repo means null.
export function deepseekFor(role: Role, cwd: string, env: Env = process.env): DeepSeek | null {
  const config = deepseekConfig(env);
  if (!config?.roles.includes(role)) return null;
  let repo: string;
  try {
    repo = realpathSync.native(repoOf(cwd));
  } catch {
    return null;
  }
  const inside = (dir: string) => { const rel = relative(dir, repo); return !rel.startsWith("..") && !isAbsolute(rel); };
  return config.repos.some(inside) ? config : null;
}
