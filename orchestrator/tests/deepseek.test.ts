import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { z } from "zod";
import { usedToday } from "../src/daily-cap.ts";
import { type DeepSeek, deepseekFor } from "../src/deepseek.ts";
import { minimalEnv } from "../src/guardrails.ts";
import { preflight } from "../src/preflight.ts";
import { claudeArgs, claudeCall, NodeFailure, registerExecutor, runAgent } from "../src/run-agent.ts";

const root = mkdtempSync(join(tmpdir(), "ds-"));
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@x.local", ...a], { cwd, stdio: "pipe" });
function repo(path: string) {
  const d = join(root, path);
  mkdirSync(d, { recursive: true });
  git(d, "init", "-q", "-b", "main");
  writeFileSync(join(d, "a.txt"), "a");
  git(d, "add", "-A");
  git(d, "commit", "-q", "-m", "base");
  return d;
}
const listed = repo("open/mine");
const sibling = repo("open-client");
const worktree = join(root, "wt");
git(listed, "worktree", "add", "-q", worktree, "-b", "ticket/x");
const siblingWorktree = join(root, "open", "wt-client");
git(sibling, "worktree", "add", "-q", siblingWorktree, "-b", "ticket/y");
test.after(() => rmSync(root, { recursive: true, force: true }));

const KEY = "fake-key-for-tests";
const on = { DEEPSEEK_ROLES: "reviewer, qa", DEEPSEEK_REPOS: join(root, "open"), DEEPSEEK_API_KEY: KEY, DEEPSEEK_MODEL: "ds-x",
  DEEPSEEK_PRICE: "0.006,0.30,1.20" };
const models = { MODEL_DEFAULT: "m", EFFORT_DEFAULT: "low", TURNS_DEFAULT: "5" };
const schema = z.object({});

test("off by default: no role listed, role not listed or repo not listed stays on the subscription", () => {
  assert.equal(deepseekFor("reviewer", listed, {}), null);
  assert.equal(deepseekFor("reviewer", listed, { ...on, DEEPSEEK_ROLES: "" }), null);
  assert.equal(deepseekFor("dev", listed, on), null);
  assert.equal(deepseekFor("reviewer", listed, { ...on, DEEPSEEK_REPOS: "" }), null);
  assert.equal(deepseekFor("reviewer", sibling, on), null);
});

test("the repo a worktree came from decides, not where the worktree is; a cwd outside git is never sent", () => {
  assert.equal(deepseekFor("reviewer", worktree, on)?.model, "ds-x");
  assert.equal(deepseekFor("reviewer", siblingWorktree, on), null);
  assert.equal(deepseekFor("reviewer", mkdtempSync(join(root, "open", "plain-")), on), null);
  assert.ok(deepseekFor("qa", sibling, { ...on, DEEPSEEK_REPOS: [listed, sibling].join(delimiter) }));
});

test("a bad config fails closed, in the call and in preflight", () => {
  const bad: [Record<string, string | undefined>, RegExp][] = [
    [{ DEEPSEEK_ROLES: "reviewer,nope" }, /DEEPSEEK_ROLES: nope/],
    [{ DEEPSEEK_ROLES: "dev" }, /DEEPSEEK_ROLES: dev/],
    [{ DEEPSEEK_ROLES: "knowledge" }, /DEEPSEEK_ROLES: knowledge/],
    [{ DEEPSEEK_API_KEY: undefined }, /missing env: DEEPSEEK_API_KEY/],
    [{ DEEPSEEK_MODEL: "" }, /missing env: DEEPSEEK_MODEL/],
    [{ DEEPSEEK_PRICE: undefined }, /DEEPSEEK_PRICE/],
    [{ DEEPSEEK_PRICE: "0.3,,1" }, /DEEPSEEK_PRICE/],
    [{ DEEPSEEK_REPOS: "relative" }, /DEEPSEEK_REPOS: relative/],
    [{ DEEPSEEK_REPOS: join(root, "missing") }, /DEEPSEEK_REPOS: .*missing/],
  ];
  const base = { ...models, TOKEN_BUDGET_TICKET: "1", PUBLISHER: "none" };
  for (const [change, message] of bad) {
    const env = { ...on, ...change };
    const named = (e: unknown) => e instanceof NodeFailure && message.test(e.message) && !e.message.includes(KEY);
    assert.throws(() => deepseekFor("reviewer", listed, env), named, String(message));
    assert.throws(() => preflight(listed, { ...base, ...env }, root), named, String(message));
  }
  preflight(listed, { ...base, ...on }, root);
});

test("the key reaches only the claude process of a routed role; off, the call is the same as before", () => {
  const env = { ...models, ...on, MODEL_REVIEWER: "m-reviewer", PATH: "/bin" };
  const req = { role: "reviewer" as const, schema };
  const off = claudeCall(req, "sys", null, env);
  assert.deepEqual(off, { args: claudeArgs(req, "sys", env), env: minimalEnv("reviewer", env) });
  assert.ok(!JSON.stringify(off).includes(KEY));

  const call = claudeCall(req, "sys", deepseekFor("reviewer", listed, env), env);
  assert.equal(call.args[call.args.indexOf("--model") + 1], "ds-x");
  assert.ok(!call.args.join(" ").includes(KEY));
  assert.deepEqual(call.env, { ...minimalEnv("reviewer", env), ANTHROPIC_BASE_URL: "https://api.deepseek.com/anthropic", ANTHROPIC_AUTH_TOKEN: KEY,
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_ATTACHMENTS: "1" });
});

test("a routed call may read only its worktree: no unscoped Read, Grep or Glob is allowed", () => {
  const env = { ...models, ...on };
  const allowed = (ds: DeepSeek | null) => {
    const { args } = claudeCall({ role: "reviewer", schema }, "sys", ds, env);
    return args.slice(args.indexOf("--allowedTools") + 1, args.indexOf("--disallowedTools"));
  };
  assert.deepEqual(allowed(deepseekFor("reviewer", listed, env)), ["Read(./**)"]);
  assert.deepEqual(allowed(null), ["Read", "Grep", "Glob"]);
});

test("a routed call is priced by DEEPSEEK_PRICE, also on failure, and the daily cap neither counts nor stops it", async () => {
  const usage = () => ({ tokens_in: 1_000_000, tokens_out: 1_000_000, cache_read: 1_000_000, cache_create: 0, cost_usd: 99, turns: 1, ms: 1 });
  let seen: DeepSeek | null | undefined;
  let failing = false;
  registerExecutor("ds-fake", { run: async (_req, ds) => {
    seen = ds;
    if (failing) throw Object.assign(new NodeFailure("turn limit"), { usage: usage() });
    return { output: {} as never, usage: usage() };
  } });
  const env = { ...on, EXECUTOR: "ds-fake", ORCH_HOME: join(root, "home"), TOKEN_CAP_DAILY: "10", RETRY_DELAYS_MS: "" };
  const before = Object.keys(env).map((k) => [k, process.env[k]] as const);
  Object.assign(process.env, env);
  const call = (role: "reviewer" | "dev") => runAgent({ role, files: [], context: "", schema, cwd: listed });
  try {
    assert.equal((await call("reviewer")).usage.cost_usd.toFixed(3), "1.506");
    assert.equal(seen?.model, "ds-x");
    assert.equal(usedToday(), 0);

    assert.equal((await call("dev")).usage.cost_usd, 99);
    assert.equal(seen, null);
    assert.equal(usedToday(), 3_000_000);
    await assert.rejects(call("dev"), /daily token cap/);

    failing = true;
    await assert.rejects(call("reviewer"), (e) => e instanceof NodeFailure && e.usage?.cost_usd.toFixed(3) === "1.506");
    assert.equal(usedToday(), 3_000_000);
  } finally {
    for (const [k, v] of before) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
