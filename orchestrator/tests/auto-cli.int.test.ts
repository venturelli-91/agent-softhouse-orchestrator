// The real `orch auto` over the real graph, git and github publisher; only the model and the `gh` program are fakes.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { createFixture, git } from "../scripts/fixture.ts";

const ROOT = resolve(import.meta.dirname, "..");
const PRELOAD = pathToFileURL(join(ROOT, "tests", "helpers", "auto-fake.ts")).href;

test("an issue becomes merged PRs, a risky one waits for the owner, and their ok in another run finishes the idea", { timeout: 600_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), "auto-"));
  if (process.env.ORCH_AGENT_USER) chmodSync(dir, 0o2770);
  try {
    const seed = createFixture(dir);
    writeFileSync(join(seed, "test/checkout.test.js"), 'import { test } from "node:test";\ntest("checkout button", () => {});\n');
    git(seed, "commit", "-qam", "green base");
    git(dir, "clone", "-q", "--bare", seed, join(dir, "remote.git"));
    const gitconfig = join(dir, "gitconfig");
    writeFileSync(gitconfig, `[url "${pathToFileURL(join(dir, "remote.git")).href}"]\n\tinsteadOf = https://github.com/ana/shop.git\n[safe]\n\tdirectory = *\n`);
    const file = join(dir, "github.json");
    const issue = { number: 3, title: "Clear button", body: "### Ideia\n\nMake the button clear\n\n### Repositório\n\nshop\n\n### Visibilidade\n\nPrivado", author: { login: "ana" }, labels: [{ name: "orch" }], comments: [], state: "OPEN" };
    writeFileSync(file, JSON.stringify({ issue, prs: [] }));
    const env = { ...process.env, EXECUTOR: "fake-cli", PUBLISHER: "github", TOKEN_BUDGET_TICKET: "100000", TOKEN_CAP_DAILY: "", NOTIFY_URL: "", GIT_CONFIG_GLOBAL: gitconfig, FAKE_GITHUB: dir,
      ORCH_HOME: join(dir, "home"), ORCH_WORK: join(dir, "work"), ORCH_INBOX: "ana/inbox" };
    const auto = () => {
      const r = spawnSync(process.execPath, ["--import", PRELOAD, "scripts/orch.ts", "auto"], { cwd: ROOT, env, encoding: "utf8", timeout: 280_000 });
      const db = JSON.parse(readFileSync(file, "utf8"));
      return { out: `${r.stdout}${r.stderr}`, db, said: db.issue.comments.map((c: { body: string }) => c.body).join("\n---\n") as string };
    };

    const talk = (login: string, body: string) => {
      const db = JSON.parse(readFileSync(file, "utf8"));
      db.issue.comments.push({ author: { login }, body, createdAt: String(db.issue.comments.length).padStart(3, "0") });
      writeFileSync(file, JSON.stringify(db));
    };
    const asked = auto();
    assert.match(asked.said, /O que entendi[\s\S]*Which label\?[\s\S]*Recomendo: Submit order/, asked.out);
    talk("eve", "ok");
    assert.equal(auto().db.issue.comments.length, 2, "a stranger does not answer for the owner");
    talk("ana", "ok");
    const shown = auto();
    assert.match(shown.said, /Deliveries, in order[\s\S]*Nada foi criado ainda/, shown.out);
    assert.equal(shown.db.prs.length, 0);
    talk("ana", "ok");

    const first = auto();
    // The second delivery touches permissions: in a live app it waits at its spec, before any code.
    assert.deepEqual(first.db.prs.map((p: { state: string }) => p.state), ["MERGED"], `${first.out}\n${first.said}`);
    assert.match(first.said, /Comecei pela entrega 1 de 2/);
    assert.match(first.said, /\*\*2\/2 Second\*\* espera você[\s\S]*risky spec: permissions/);
    assert.match(first.db.prs[0].body, /unattended/);
    assert.doesNotMatch(first.db.prs[0].body, /approved by a human/);

    // On the cloud runner each run is another machine: carry the state over as the workflow does.
    if (process.env.ORCH_AGENT_USER) {
      const state = (mode: string) => execFileSync("bash", ["templates/inbox/state.sh", mode, env.ORCH_HOME, env.ORCH_WORK, join(dir, "store")], { cwd: ROOT, stdio: "pipe" });
      const runnable = () => execFileSync("sudo", ["find", env.ORCH_WORK, "-type", "f", "-perm", "/111", "-not", "-path", "*/.git/*"], { encoding: "utf8" }).split("\n").sort();
      const before = runnable();
      state("save");
      execFileSync("sudo", ["rm", "-rf", env.ORCH_HOME, env.ORCH_WORK]);
      state("restore");
      assert.deepEqual(runnable(), before, "restoring must not make files executable");
    }

    const quiet = auto();
    assert.equal(quiet.db.issue.comments.length, first.db.issue.comments.length, quiet.out);

    talk("eve", "ok");
    assert.equal(auto().db.prs.length, 1, "a stranger's ok must not count");

    talk("ana", "ok");
    const coded = auto();
    assert.deepEqual(coded.db.prs.map((p: { state: string }) => p.state), ["MERGED", "OPEN"], `${coded.out}\n${coded.said}`);
    assert.match(coded.said, /\*\*2\/2 Second\*\* espera você[\s\S]*Motivo:\*\* risk: permissions[\s\S]*pull\/2/);

    talk("ana", "ok");
    const last = auto();
    assert.deepEqual([last.db.prs[1].state, last.db.issue.state], ["MERGED", "CLOSED"], `${last.out}\n${last.said}`);
  } finally {
    if (process.env.ORCH_AGENT_USER) spawnSync("sudo", ["rm", "-rf", dir]);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
