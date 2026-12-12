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

const PLAIN = /^(core\.(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks)|remote\.[\w.-]+\.(url|fetch|gh-resolved)|branch\.[\w./-]+\.(remote|merge))$/;

// The keys of a .git/config that are not plain repository data: filters, helpers, includes and ssh commands can all run a program.
export function oddConfigKeys(text: string): string[] {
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
    if (!m || !PLAIN.test(key) || (key.endsWith(".url") && !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(m[2]))) odd.push(key);
  }
  return odd;
}

// Before git or gh runs in an app's checkout with the token in reach: nothing of the agent user is alive to change it, and its config is plain.
export function guardRemote(checkout: string, src: Env = process.env) {
  const user = agentUser(src);
  if (!user) return;
  spawnSync("sudo", ["-n", "pkill", "-KILL", "-u", user]);
  const odd = oddConfigKeys(readFileSync(join(checkout, ".git", "config"), "utf8"));
  // It would make git read another config than the one checked above.
  if (existsSync(join(checkout, ".git", "commondir"))) odd.push("commondir");
  if (odd.length) throw new Error(`.git/config has settings that could run a program (${odd.slice(0, 5).join(", ")}): refusing to use the network there`);
}
