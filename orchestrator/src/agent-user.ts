// With ORCH_AGENT_USER set (the cloud runner), everything that can run agent-written code runs as that OS user, which has no sudo and
// cannot read this process's environment, where the GitHub token lives. Unset (a local machine) changes nothing.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Env } from "./agent-env.ts";

export type Call = { bin: string; args: string[]; env: Env };

// The machine may set these for every login, pointing into the home of the user that starts us.
const NOT_OURS = ["XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_RUNTIME_DIR"].flatMap((k) => ["-u", k]);

export const agentUser = (src: Env = process.env) => src.ORCH_AGENT_USER || "";

export function asAgent(call: Call, src: Env = process.env): Call {
  const user = agentUser(src);
  if (!user) return call;
  if (!/^[a-z_][a-z0-9_-]*$/.test(user)) throw new Error("ORCH_AGENT_USER must be a plain user name");
  const env: Env = { ...call.env, HOME: `/home/${user}` };
  const names = Object.keys(env).filter((k) => env[k] !== undefined && k !== "PATH" && k !== "HOME");
  // Names only in the arguments: values stay in the environment, out of `ps`. sudo replaces PATH and HOME, so `env` sets them back.
  return { bin: "sudo", env, args: ["-n", "-u", user, `--preserve-env=${names.join(",")}`, "--", "env", ...NOT_OURS, `PATH=${env.PATH ?? ""}`, `HOME=${env.HOME}`, call.bin, ...call.args] };
}

const PLAIN = /^(core\.(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks)|branch\.[\w./-]+\.(remote|merge))$/;

// What in a .git/config is not plain data of a clone of `slug`. Filters, helpers, includes and ssh commands can run a program;
// another URL or refspec would publish to, or build on, a repository nobody chose.
export function oddConfigKeys(text: string, slug: string): string[] {
  const origin: Record<string, string[]> = {
    "remote.origin.url": [`https://github.com/${slug}.git`, `https://github.com/${slug}`],
    "remote.origin.fetch": ["+refs/heads/*:refs/remotes/origin/*"],
    "remote.origin.gh-resolved": ["base"],
  };
  let section = "";
  const odd: string[] = [];
  for (const l of text.split("\n").map((x) => x.trim()).filter((x) => x && !/^[#;]/.test(x))) {
    const head = /^\[([\w.-]+)(?: "([^"\\]*)")?\]$/.exec(l);
    if (head) {
      section = head[1].toLowerCase() + (head[2] === undefined ? "" : `.${head[2]}`);
      continue;
    }
    const m = /^([\w-]+)\s*=\s*(.*)$/.exec(l);
    const key = m ? `${section}.${m[1].toLowerCase()}` : l;
    if (!m || !(PLAIN.test(key) || origin[key]?.includes(m[2]))) odd.push(key);
  }
  return odd;
}

// One kill is not enough: a process that keeps forking can outlive it.
export function killAgent(src: Env = process.env) {
  const user = agentUser(src);
  if (!user) return;
  for (let i = 0; i < 50; i++) {
    spawnSync("sudo", ["-n", "pkill", "-KILL", "-u", user]);
    if (spawnSync("pgrep", ["-u", user]).status === 1) return;
    spawnSync("sleep", ["0.1"]);
  }
  throw new Error(`processes of ${user} are still alive: refusing to go on`);
}

// Before git or gh runs in an app's checkout with the token in reach: nothing of the agent user is alive to change it, and its config is
// a plain clone of the repo this run works on (ORCH_APP_SLUG, set by `orch auto`).
export function guardRemote(checkout: string, src: Env = process.env) {
  if (!agentUser(src)) return;
  if (!src.ORCH_APP_SLUG) throw new Error("missing env: ORCH_APP_SLUG");
  killAgent(src);
  const odd = oddConfigKeys(readFileSync(join(checkout, ".git", "config"), "utf8"), src.ORCH_APP_SLUG);
  // It would make git read another config than the one checked above.
  if (existsSync(join(checkout, ".git", "commondir"))) odd.push("commondir");
  if (odd.length) throw new Error(`.git/config is not a plain clone of ${src.ORCH_APP_SLUG} (${odd.slice(0, 5).join(", ")}): refusing to use the network there`);
}
