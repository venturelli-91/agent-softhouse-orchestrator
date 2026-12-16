import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { agentUser, asAgent } from "./agent-user.ts";
import { NodeFailure } from "./node-failure.ts";
import { dailyCapReached, recordUsage } from "./daily-cap.ts";
import { type DeepSeek, deepseekFor } from "./deepseek.ts";
import { minimalEnv, PERMISSIONS, readEnv, permissionArgs, SHELL, tokens, NODE_TIMEOUT_MS, type Role } from "./guardrails.ts";

export type Usage = {
  tokens_in: number;
  tokens_out: number;
  cache_read: number;
  cache_create: number;
  cost_usd: number;
  turns: number;
  ms: number;
  model?: string; // as the CLI reports it; several are joined with "+"
};

// The node builds the minimal context from the state; the executor only knows role + text.
export type Req<T> = {
  role: Role;
  files: string[]; // names in AGENTS_DIR, without .md
  context: string;
  schema: z.ZodType<T>;
  cwd: string;
  test?: string | string[]; // the repo's test command(s), only used to build the dev's allowlist
  base?: string; // the ticket's base commit, only used to build the dev's allowlist
  critical?: boolean; // a P0/incident ticket: the model comes from MODEL_CRITICAL, not MODEL_DEFAULT
};
export type Result<T> = { output: T; usage: Usage };
export interface Executor {
  run<T>(req: Req<T>, ds?: DeepSeek | null): Promise<Result<T>>;
}

export { NodeFailure };
// A failure worth retrying (API busy, overloaded, rate limited). A usage limit is not: waiting seconds will not fix it.
export class TransientFailure extends NodeFailure {}
// The agent used every turn it had: the work is too big for one session, so running it again as it is cannot help.
export class TurnLimit extends NodeFailure {}

const TRANSIENT = /api_error|overloaded|rate.?limit|429|529|503/i;
const USAGE_LIMIT = /usage limit|hit your .*limit/i;

// RETRY_DELAYS_MS="5000,20000" = up to two retries with those waits; empty disables.
export async function withRetry<T>(fn: () => Promise<T>,
  delays = (process.env.RETRY_DELAYS_MS ?? "5000,20000").split(",").filter(Boolean).map(Number)): Promise<T> {
  for (const wait of [...delays, null]) {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof TransientFailure) || wait === null) throw e;
      await new Promise((ok) => setTimeout(ok, wait));
    }
  }
  throw new Error("unreachable");
}

// Titles, criteria, summaries and explanations become the pull request, so they cannot follow the language of the request.
export const ENGLISH =
  "Write every field of your answer, code, comments and docs in English, whatever language the request is in. " +
  "What keeps its own language: text you quote, the text the app shows to its users (it follows the app or, in a new app, the request), study notes, and messages to the CEO when the context says so.";

export function loadPrompt(files: string[], dir = process.env.AGENTS_DIR): string {
  if (!dir) throw new NodeFailure("missing env: AGENTS_DIR");
  const prompts = files
    .map((a) => {
      const body = readFileSync(join(dir, `${a}.md`), "utf8").replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim();
      if (/^Leia .* e siga\.$/.test(body)) throw new NodeFailure(`AGENTS_DIR=${dir} holds pointer stubs, point it at orchestrator/agents`);
      return body;
    })
    .join("\n\n---\n\n");
  return `${prompts}\n\n---\n\n${ENGLISH}`;
}

// The CLI does not know the draft 2020-12 that zod declares in $schema.
const jsonSchema = (s: z.ZodType) => ({ ...z.toJSONSchema(s), $schema: undefined });

// --max-turns counts the StructuredOutput turn of --json-schema, hence the +1. TURNS 0 = no turn limit.
// No --bare (it ignores the subscription login); the context is trimmed by the other flags.
export function claudeArgs(req: Pick<Req<unknown>, "role" | "schema" | "test" | "base" | "critical">, system: string, env = process.env): string[] {
  const turns = Number(readEnv("TURNS", req.role, env));
  return [
    "-p",
    "--model", readEnv("MODEL", req.role, env, req.critical),
    "--effort", readEnv("EFFORT", req.role, env),
    ...(turns ? ["--max-turns", String(turns + 1)] : []),
    "--system-prompt", system,
    "--output-format", "json",
    "--json-schema", JSON.stringify(jsonSchema(req.schema as z.ZodType)),
    "--setting-sources", "",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--no-session-persistence",
    ...permissionArgs(req.role, req.test, req.base),
  ];
}

// The key is added here and not in minimalEnv, which also runs the repo's own tests.
// The CLI attaches any @path in the prompt, also outside the cwd and without a tool call, so the Read rule alone does not confine a role.
export function claudeCall(req: Parameters<typeof claudeArgs>[0], system: string, ds: DeepSeek | null, env: NodeJS.ProcessEnv = process.env) {
  return {
    args: claudeArgs(req, system, ds ? { ...env, [`MODEL_${req.role.toUpperCase()}`]: ds.model } : env),
    env: {
      ...minimalEnv(req.role, env), ...(PERMISSIONS[req.role].tools.includes(SHELL) ? {} : { CLAUDE_CODE_DISABLE_ATTACHMENTS: "1" }),
      // A machine with no browser login (the cloud runner) signs in with this token; a routed call must not carry it.
      ...(env.CLAUDE_CODE_OAUTH_TOKEN && !ds ? { CLAUDE_CODE_OAUTH_TOKEN: env.CLAUDE_CODE_OAUTH_TOKEN } : {}), ...ds?.env,
      // The isolated dev may add libraries: its commands run through a wrapper (isolate.sh) that hides the CLI's token, and no install script or build runs there.
      ...(agentUser(env) ? { CLAUDE_CODE_SHELL_PREFIX: "/usr/local/bin/orch-shell", npm_config_ignore_scripts: "true", UV_NO_BUILD: "1" } : {}),
    },
  };
}

// A timeout is the work outgrowing one session, like max_turns: the dev hands the rest to the planner.
export const spawnError = (role: Role, e: Error) =>
  e.name === "AbortError" ? new TurnLimit(`${role}: timeout`) : new NodeFailure(`${role}: ${e.message}`);

const claudeSubscription: Executor = {
  async run<T>(req: Req<T>, ds: DeepSeek | null = null): Promise<Result<T>> {
    const { args, env } = claudeCall(req, loadPrompt(req.files), ds);
    const t0 = Date.now();
    const raw = await new Promise<string>((ok, fail) => {
      const call = asAgent({ bin: "claude", args, env });
      const p = spawn(call.bin, call.args, { cwd: req.cwd, env: call.env as NodeJS.ProcessEnv, signal: AbortSignal.timeout(NODE_TIMEOUT_MS) });
      let out = "";
      let err = "";
      p.stdout.on("data", (d) => (out += d));
      p.stderr.on("data", (d) => (err += d));
      p.on("error", (e) => fail(spawnError(req.role, e)));
      p.on("close", (code) => (out ? ok(out) : fail(new NodeFailure(`${req.role}: exit ${code}: ${err.slice(0, 300)}`))));
      p.stdin.end(req.context);
    });

    return parseOutput(req.role, raw, req.schema, Date.now() - t0);
  },
};

// Output of `claude -p --output-format json` -> validated result. Any deviation is a failure.
export function parseOutput<T>(role: Role, raw: string, schema: z.ZodType<T>, ms: number): Result<T> {
  let r;
  try {
    r = JSON.parse(raw);
  } catch {
    throw new NodeFailure(`${role}: output is not JSON`);
  }
  if (r.is_error || r.subtype !== "success") {
    const text = `${r.terminal_reason} ${typeof r.result === "string" ? r.result : ""}`;
    // The plan limit is named, so an unattended run waits for it instead of calling a person.
    const why = USAGE_LIMIT.test(text) ? `${role}: usage limit reached` : `${role}: ${r.subtype ?? "error"} (${r.terminal_reason})`;
    const failure = new (TRANSIENT.test(text) && !USAGE_LIMIT.test(text) ? TransientFailure : r.terminal_reason === "max_turns" ? TurnLimit : NodeFailure)(why);
    if (r.usage) failure.usage = usageOf(r, ms);
    throw failure;
  }
  const output = schema.safeParse(r.structured_output);
  if (!output.success) {
    const failure = new NodeFailure(`${role}: invalid output: ${output.error.message.slice(0, 300)}`);
    failure.usage = usageOf(r, ms);
    throw failure;
  }
  return { output: output.data, usage: usageOf(r, ms) };
}

function usageOf(r: { usage: Record<string, number>; modelUsage?: object; total_cost_usd: number; num_turns: number }, ms: number): Usage {
  const u = r.usage;
  return {
    tokens_in: u.input_tokens,
    tokens_out: u.output_tokens,
    cache_read: u.cache_read_input_tokens,
    cache_create: u.cache_creation_input_tokens,
    cost_usd: r.total_cost_usd,
    turns: r.num_turns,
    ms,
    model: Object.keys(r.modelUsage ?? {}).join("+") || undefined,
  };
}

const executors: Record<string, Executor> = { "claude-subscription": claudeSubscription };
// Hook for other executors (and for fake nodes in tests).
export const registerExecutor = (name: string, ex: Executor) => void (executors[name] = ex);

export async function runAgent<T>(req: Req<T>): Promise<Result<T>> {
  const name = process.env.EXECUTOR ?? "claude-subscription";
  const ex = executors[name];
  if (!ex) throw new NodeFailure(`unknown EXECUTOR: ${name}`);
  // The daily cap protects the subscription, so a call routed to DeepSeek is outside it; the per-ticket budget still counts it (except docs).
  const ds = deepseekFor(req.role, req.cwd);
  const capped = ds ? null : dailyCapReached();
  if (capped) throw new NodeFailure(capped);
  // Recorded per attempt: a transient failure that spent tokens counts even when the retry succeeds.
  const spent = (u: Usage) => {
    if (ds) u.cost_usd = ds.cost(u);
    else recordUsage(tokens(u));
  };
  return withRetry(async () => {
    try {
      const result = await ex.run(req, ds);
      spent(result.usage);
      return result;
    } catch (e) {
      if (e instanceof NodeFailure && e.usage) spent(e.usage);
      throw e;
    }
  });
}
