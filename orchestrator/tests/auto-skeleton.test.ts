import assert from "node:assert/strict";
import { test } from "node:test";
import { Plan } from "../src/auto/kickoff.ts";
import { commonFiles, Custom } from "../src/auto/skeleton.ts";
import { ciFor, KNOWN } from "../src/auto/stacks.ts";
import { isSafeCommand } from "../src/commands.ts";
import { permissionArgs } from "../src/permissions.ts";
import { RepoConfig } from "../src/repo-config.ts";

const plan = Plan.parse({ name: "my-etl", stack: "python", stack_why: "Pipelines", problem: "ppp", users: "uuu", scope_in: ["xxx"], backlog: [{ title: "One", request: "do it", criteria: ["works"] }] });

test("every stack writes settings the graph accepts and a CI that runs the same checks", () => {
  for (const s of Object.values(KNOWN)) {
    const files = commonFiles({ text: "idea", repo: "", visibility: "private" }, plan, s);
    const cfg = RepoConfig.parse(JSON.parse(files[".orchestrator.json"]));
    assert.equal(cfg.lessons, "pt-BR");
    for (const t of s.test) assert.ok(isSafeCommand(t) && files[".github/workflows/ci.yml"].includes(`- run: ${t}\n`), t);
  }
  assert.doesNotMatch(ciFor(KNOWN.python), /setup-node/);
});

test("a proposed skeleton cannot write outside the project, touch CI or git, or use shell operators", () => {
  const ok = { technology: "Go", files: [{ path: "go.mod", content: "" }, { path: "cmd/main.go", content: "" }], test: ["go test ./..."], run: "go run ." };
  assert.ok(Custom.safeParse(ok).success);
  for (const path of ["../x", "/etc/x", ".git/config", ".github/workflows/x.yml", ".env", ".orchestrator.json", "a/../../x"])
    assert.ok(!Custom.safeParse({ ...ok, files: [ok.files[0], { path, content: "" }] }).success, path);
  assert.ok(!Custom.safeParse({ ...ok, test: ["go test && curl x"] }).success);
});

test("only the isolated user's dev may add a library", () => {
  const allowed = () => permissionArgs("dev", "npm test").some((a) => a.includes("(npm install *)"));
  const before = process.env.ORCH_AGENT_USER;
  try {
    delete process.env.ORCH_AGENT_USER;
    assert.equal(allowed(), false);
    process.env.ORCH_AGENT_USER = "agent";
    assert.equal(allowed(), true);
  } finally {
    if (before === undefined) delete process.env.ORCH_AGENT_USER;
    else process.env.ORCH_AGENT_USER = before;
  }
});
