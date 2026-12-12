// With ORCH_AGENT_USER set (the cloud runner), everything that can run agent-written code runs as that OS user, which has no sudo and
// cannot read this process's environment, where the GitHub token lives. Unset (a local machine) changes nothing.
import type { Env } from "./agent-env.ts";

export type Call = { bin: string; args: string[]; env: Env };

export const agentUser = (src: Env = process.env) => src.ORCH_AGENT_USER || "";

export function asAgent(call: Call, src: Env = process.env): Call {
  const user = agentUser(src);
  if (!user) return call;
  if (!/^[a-z_][a-z0-9_-]*$/.test(user)) throw new Error("ORCH_AGENT_USER must be a plain user name");
  const env: Env = { ...call.env, HOME: `/home/${user}` };
  const names = Object.keys(env).filter((k) => env[k] !== undefined && k !== "PATH" && k !== "HOME");
  // Names only in the arguments: values stay in the environment, out of `ps`. sudo replaces PATH and HOME, so `env` sets them back.
  return { bin: "sudo", env, args: ["-n", "-u", user, `--preserve-env=${names.join(",")}`, "--", "env", `PATH=${env.PATH ?? ""}`, `HOME=${env.HOME}`, call.bin, ...call.args] };
}
