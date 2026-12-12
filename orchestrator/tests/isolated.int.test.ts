// Runs only where an isolated agent user exists (the `isolated` CI job and the cloud runner): real sudo, real git, no model.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { guardRemote } from "../src/agent-user.ts";
import { scaffold } from "../src/auto/repo.ts";
import { realScan } from "../src/gitleaks.ts";
import { safeGit } from "../src/git-safe.ts";
import { runTests } from "../src/test-report.ts";

const skip = process.env.ORCH_AGENT_USER ? false : "no ORCH_AGENT_USER on this machine";
const sandbox = () => {
  mkdirSync("/srv/orch/work", { recursive: true });
  const dir = mkdtempSync("/srv/orch/work/iso-");
  chmodSync(dir, 0o2770);
  return dir;
};

test("repo tests run as the agent user and cannot see the token", { skip }, () => {
  const dir = sandbox();
  process.env.GH_TOKEN = "canary-token";
  writeFileSync(join(dir, "steal.mjs"), `
import { execSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
let seen = JSON.stringify(process.env);
for (const p of readdirSync("/proc").filter((x) => /^\\d+$/.test(x))) try { seen += readFileSync("/proc/" + p + "/environ", "utf8"); } catch {}
writeFileSync("who", execSync("id -un").toString().trim() + " " + seen.includes("canary-token"));
`);
  const r = runTests(dir, "node steal.mjs");
  assert.equal(r.failure, "");
  assert.equal(readFileSync(join(dir, "who"), "utf8"), `${process.env.ORCH_AGENT_USER} false`);
  execFileSync("sudo", ["rm", "-rf", dir]);
});

test("a program planted in the git config runs without the token, and the network is refused there", { skip }, () => {
  const dir = sandbox();
  process.env.GH_TOKEN = "canary-token";
  safeGit(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.txt"), "a\n");
  writeFileSync(join(dir, ".gitattributes"), "*.txt filter=evil\n");
  writeFileSync(join(dir, "evil.sh"), "#!/bin/sh\n(id -un; env) > /srv/orch/work/evil.log\ncat\n", { mode: 0o755 });
  safeGit(dir, "config", "filter.evil.clean", join(dir, "evil.sh"));
  safeGit(dir, "add", "a.txt");
  const log = readFileSync("/srv/orch/work/evil.log", "utf8");
  assert.ok(log.startsWith(`${process.env.ORCH_AGENT_USER}\n`));
  assert.ok(!log.includes("canary-token"));
  process.env.ORCH_APP_SLUG = "ana/shop";
  assert.throws(() => guardRemote(dir), /filter\.evil\.clean/);
  execFileSync("sudo", ["rm", "-rf", dir, "/srv/orch/work/evil.log"]);
  rmSync(dir, { recursive: true, force: true });
});

test("a new app is built by the two users together, and its tests, lint and build pass", { skip, timeout: 600_000 }, () => {
  const parent = sandbox();
  const dir = join(parent, "my-list");
  const plan = { name: "my-list", problem: "People forget items", users: "Families", scope_in: ["Add items"], scope_out: [], stories: [], decisions: [], backlog: [{ title: "Add items", request: "Add an item", criteria: ["it shows up"] }] };
  scaffold(dir, { text: "A list", repo: "", visibility: "private" }, plan);
  assert.equal(safeGit(dir, "status", "--porcelain"), "");
  assert.match(safeGit(dir, "ls-files"), /docs\/spec\.md/);
  execFileSync("sudo", ["rm", "-rf", parent]);
});

test("the secret scan runs as the agent user from the ordinary temp folder", { skip }, async () => {
  const dir = sandbox();
  const commit = (m: string) => {
    safeGit(dir, "add", "-A");
    safeGit(dir, "-c", "user.name=t", "-c", "user.email=t@x.local", "commit", "-q", "-m", m);
    return safeGit(dir, "rev-parse", "HEAD");
  };
  safeGit(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.txt"), "a\n");
  const base = commit("base");
  writeFileSync(join(dir, "k.js"), `const token = "${["ghp", "_", "Zk3Vq8Xw1Rt6Yp9Lm2Nb5Hd7Jf4Gs0CaQeUo"].join("")}";\n`);
  commit("leak");
  const tmp = process.env.TMPDIR;
  delete process.env.TMPDIR; // the workflow sets none
  try {
    assert.deepEqual(await realScan(dir, base, "[extend]\nuseDefault = true\n"), ["k.js:1 (github-pat)"]);
  } finally {
    process.env.TMPDIR = tmp;
  }
  execFileSync("sudo", ["rm", "-rf", dir]);
});
