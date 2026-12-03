import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { dailyCapReached, recordUsage, usedToday } from "../src/daily-cap.ts";
import { NodeFailure, registerExecutor, runAgent, TransientFailure } from "../src/run-agent.ts";

test("the daily cap counts only the last 24h and is off when unset", () => {
  const home = mkdtempSync(join(tmpdir(), "cap-"));
  const env = { ORCH_HOME: home, TOKEN_CAP_DAILY: "1000" };
  const now = Date.now();
  recordUsage(900, env, now - 25 * 3_600_000);
  recordUsage(600, env, now - 3_600_000);
  assert.equal(usedToday(env, now), 600);
  assert.equal(dailyCapReached(env, now), null);
  recordUsage(400, env, now);
  assert.match(dailyCapReached(env, now)!, /daily token cap reached \(1000 >= 1000/);
  assert.equal(dailyCapReached({ ORCH_HOME: home }, now), null);
  const off = { ORCH_HOME: mkdtempSync(join(tmpdir(), "cap-off-")) };
  recordUsage(5, off, now);
  assert.equal(usedToday(off, now), 0);
  rmSync(home, { recursive: true, force: true });
});

test("every attempt that reports usage reaches the ledger, not only the last one", async () => {
  const home = mkdtempSync(join(tmpdir(), "cap-retry-"));
  const usage = (tokens_in: number) => ({ tokens_in, tokens_out: 0, cache_read: 0, cache_create: 0, cost_usd: 0, turns: 1, ms: 1 });
  const fail = (e: NodeFailure, n: number) => { e.usage = usage(n); throw e; };
  const steps: (() => unknown)[] = [];
  registerExecutor("cap-fake", { run: async () => steps.shift()!() as never });
  const keys = ["EXECUTOR", "ORCH_HOME", "TOKEN_CAP_DAILY", "RETRY_DELAYS_MS"] as const;
  const before = keys.map((k) => process.env[k]);
  Object.assign(process.env, { EXECUTOR: "cap-fake", ORCH_HOME: home, TOKEN_CAP_DAILY: "100000", RETRY_DELAYS_MS: "0,0" });
  const run = () => runAgent({ role: "qa", files: [], context: "", schema: z.object({}), cwd: home });
  try {
    steps.push(() => fail(new TransientFailure("busy"), 100), () => ({ output: {}, usage: usage(10) }));
    await run();
    assert.equal(usedToday(), 110);
    steps.push(() => fail(new TransientFailure("busy"), 200), () => fail(new NodeFailure("turn limit"), 30));
    await assert.rejects(run(), /turn limit/);
    assert.equal(usedToday(), 340);
  } finally {
    keys.forEach((k, i) => { if (before[i] === undefined) delete process.env[k]; else process.env[k] = before[i]; });
    rmSync(home, { recursive: true, force: true });
  }
});
