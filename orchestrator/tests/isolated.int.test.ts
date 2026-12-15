// Runs only where an isolated agent user exists (the `isolated` CI job and the cloud runner): real sudo, real git, no model.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { guardRemote } from "../src/agent-user.ts";
import { Plan } from "../src/auto/kickoff.ts";
import { scaffold } from "../src/auto/skeleton.ts";
import { verifyEvidence } from "../src/evidence.ts";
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

const go = async () => ({
  technology: "Go", prepare: ["go mod tidy"], test: ["go vet ./...", "go test ./..."], run: "go run .",
  files: [
    { path: ".gitignore", content: "bin/\n" }, { path: "go.mod", content: "module example.com/mylist\n\ngo 1.22\n" },
    { path: "main.go", content: 'package main\n\nimport "fmt"\n\nfunc Name() string { return "my-list" }\n\nfunc main() { fmt.Println(Name()) }\n' },
    { path: "main_test.go", content: 'package main\n\nimport "testing"\n\nfunc TestName(t *testing.T) {\n\tif Name() != "my-list" {\n\t\tt.Fatal("wrong name")\n\t}\n}\n' },
  ],
});

for (const stack of ["web", "node", "python", "other"] as const)
test(`a new ${stack} project is built by the two users together and its checks pass`, { skip, timeout: 600_000 }, async () => {
  const parent = sandbox();
  const dir = join(parent, "my-list");
  const plan = Plan.parse({ name: "my-list", stack, stack_why: "Go", problem: "People forget items", users: "Families", scope_in: ["Add items"], scope_out: [], stories: [], decisions: [], backlog: [{ title: "Add items", request: "Add an item", criteria: ["it shows up"] }] });
  await scaffold(dir, { text: "A list", repo: "", visibility: "private" }, plan, go);
  assert.equal(safeGit(dir, "status", "--porcelain"), "");
  assert.match(safeGit(dir, "ls-files"), /docs\/product\/spec\.md/);
  if (stack === "python") {
    // A delivery that adds a library: the agent user installs it and the verification rebuilds everything from the lockfile.
    const base = safeGit(dir, "rev-parse", "HEAD").trim();
    execFileSync("sudo", ["-n", "-u", process.env.ORCH_AGENT_USER!, "--", "env", "HOME=/home/agent", `PATH=${process.env.PATH}`, "uv", "add", "duckdb"], { cwd: dir, stdio: "pipe" });
    writeFileSync(join(dir, "tests", "test_sum.py"), "import duckdb\n\n\ndef test_sum():\n    assert duckdb.sql('select 1 + 1').fetchall() == [(2,)]\n");
    safeGit(dir, "add", "-A");
    safeGit(dir, "-c", "user.name=t", "-c", "user.email=t@x.local", "commit", "-q", "-m", "sum");
    const as = (...cmd: string[]) => execFileSync("sudo", ["-n", "-u", process.env.ORCH_AGENT_USER!, "--", "env", "HOME=/home/agent", `PATH=${process.env.PATH}`, ...cmd], { cwd: dir, encoding: "utf8" });
    assert.equal(as("uv", "run", "python", "-m", "app").trim(), "my-list", "the command the README gives starts the app");
    const commands = ["uv run pytest", "uv run ruff check"];
    const first = verifyEvidence(dir, base, commands);
    assert.ok(!first.ok && first.host?.some((h) => h.startsWith("pyproject.toml@")));
    const v = verifyEvidence(dir, base, commands, false, first.host);
    assert.ok(v.ok, JSON.stringify(v));
  }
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
