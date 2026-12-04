// The webcheck collector against a real fixture app, without a browser (browse = false): build, HTTP checks, server log, cleanup.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebcheckConfig } from "../src/repo-config.ts";
import { answers, AppFailure, playwrightCollector } from "../src/webcheck.ts";
import { NodeFailure } from "../src/run-agent.ts";

process.env.ORCH_HOME = realpathSync.native(mkdtempSync(join(tmpdir(), "wc-home-")));
const SECRET = "s3cr3t-value-42";
process.env.TOKEN = SECRET;
const APP = join(import.meta.dirname, "helpers", "webcheck-app.mjs");

const freePort = () =>
  new Promise<number>((ok) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => ok(port));
    });
  });
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@x.local", ...a], { cwd, encoding: "utf8" });

async function fixture(build: string | undefined, checks: object[]) {
  const port = await freePort();
  // The CI runner's tmpdir is an 8.3 short name (RUNNER~1); `~` is not allowed in a plain command, so expand it.
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "wc-")));
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, ".gitignore"), "dist/\n");
  writeFileSync(join(dir, "README.md"), "app\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  const cfg = WebcheckConfig.parse({ serve: `node ${APP} serve ${port}`, base_url: `http://127.0.0.1:${port}`, env: ["TOKEN"], timeout_s: 30,
    ...(build && { build: `node ${APP} ${build}` }), checks });
  return { cfg, dir, collect: (id: string) => playwrightCollector(cfg, dir, { id, sha: "x" }, false) };
}
const OK = { method: "GET", path: "/api/ok", expect_status: 200 };

test("build runs before serve with NODE_ENV=production", async () => {
  const f = await fixture("build", [OK]);
  assert.deepEqual((await f.collect("T-1")).problems, []);
});

test("a failing build is a finding with the masked output", async () => {
  const f = await fixture("build-fail", [OK]);
  await assert.rejects(f.collect("T-2"), (e: Error) => {
    assert.ok(e instanceof AppFailure);
    assert.match(e.message, /build failed/);
    assert.match(e.message, /\*\*\*/);
    assert.doesNotMatch(e.message, new RegExp(SECRET));
    return true;
  });
});

test("a build that dirties the tree is a finding and the tree is restored", async () => {
  const f = await fixture("build-dirty", [OK]);
  const { problems } = await f.collect("T-3");
  assert.equal(problems.length, 1);
  assert.match(problems[0], /build left files git does not ignore: README\.md/);
  assert.equal(git(f.dir, "status", "--porcelain", "--untracked-files=all"), "");
});

test("a failing build that dirties the tree still restores it", async () => {
  const f = await fixture("build-fail-dirty", [OK]);
  await assert.rejects(f.collect("T-8"), AppFailure);
  assert.equal(git(f.dir, "status", "--porcelain", "--untracked-files=all"), "");
});

test("ignored build output is removed after the run, so it never reaches the next evidence check", async () => {
  const f = await fixture("build", [OK]);
  await f.collect("T-9");
  assert.equal(existsSync(join(f.dir, "dist")), false);
});

test("a check with the wrong status is a finding", async () => {
  const f = await fixture(undefined, [{ method: "GET", path: "/api/boom", expect_status: 200 }]);
  const { problems } = await f.collect("T-4");
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^http 500 on GET \/api\/boom/);
});

test("an app that crashes on a request is a finding with its masked log tail", async () => {
  const f = await fixture(undefined, [{ method: "GET", path: "/api/crash", expect_status: 200 }]);
  const { problems } = await f.collect("T-5");
  assert.match(problems.join("\n"), /the app exited while being checked/);
  assert.match(problems.join("\n"), /crash-marker \*\*\*/);
  assert.doesNotMatch(problems.join("\n"), new RegExp(SECRET));
});

test("the crash comes first, with its log, even when every later check is unreachable", async () => {
  const crash = { method: "GET", path: "/api/crash", expect_status: 200 };
  const f = await fixture(undefined, Array(10).fill(crash));
  const { problems } = await f.collect("T-10");
  assert.match(problems[0], /^the app exited while being checked/);
  assert.match(problems[0], /crash-marker/);
});

test("the server is stopped after the run and its raw log is removed", async () => {
  const f = await fixture(undefined, [OK]);
  await f.collect("T-6");
  assert.equal(await answers(f.cfg.base_url), false);
  assert.equal(existsSync(join(process.env.ORCH_HOME!, "webcheck-T-6.log")), false);
});

test("a port that already answers is refused", async () => {
  const f = await fixture(undefined, [OK]);
  const busy = (await import("node:http")).createServer((_q, r) => r.end("other")).listen(Number(new URL(f.cfg.base_url).port), "127.0.0.1");
  await new Promise((r) => busy.once("listening", r));
  try {
    await assert.rejects(f.collect("T-7"), (e: Error) => e instanceof NodeFailure && /already answers/.test(e.message));
  } finally {
    busy.close();
  }
});
