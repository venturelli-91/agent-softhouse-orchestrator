import { SPECIALTIES } from "../src/specialties.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { permissionArgs, SHELL, verifyEvidence } from "../src/guardrails.ts";
import { type DeployConfig, LoadConfig, loadRepoConfig, promotes, stageOf, WebcheckConfig } from "../src/repo-config.ts";

process.env.ORCH_HOME = mkdtempSync(join(tmpdir(), "rc-home-"));
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@x.local", ...a], { cwd, encoding: "utf8" }).trim();
function repo(config?: string) {
  const d = mkdtempSync(join(tmpdir(), "rc-"));
  git(d, "init", "-q", "-b", "main");
  writeFileSync(join(d, "a.txt"), "a");
  if (config) writeFileSync(join(d, ".orchestrator.json"), config);
  git(d, "add", "-A");
  git(d, "commit", "-q", "-m", "base");
  return { d, base: git(d, "rev-parse", "HEAD") };
}

test("the config comes from the base commit, with safe defaults", () => {
  const none = repo();
  assert.deepEqual(loadRepoConfig(none.d, none.base), { test: "npm test", merge: "pr", push_remote: "origin", base_repo: "", disclosure: true,
    install: false, setup: [], env: [], deploy: null, webcheck: null, load: null, specialties: [...SPECIALTIES], stack: "", project_docs: [], lessons: "", specs: false });
  const some = repo('{"test":"pytest -q","merge":"auto"}');
  assert.deepEqual(loadRepoConfig(some.d, some.base), { test: "pytest -q", merge: "auto", push_remote: "origin", base_repo: "", disclosure: true,
    install: false, setup: [], env: [], deploy: null, webcheck: null, load: null, specialties: [...SPECIALTIES], stack: "", project_docs: [], lessons: "", specs: false });
  // an uncommitted edit of the file does not count
  writeFileSync(join(some.d, ".orchestrator.json"), '{"test":"rm -rf x"}');
  assert.equal(loadRepoConfig(some.d, some.base).test, "pytest -q");
  [none.d, some.d].forEach((d) => rmSync(d, { recursive: true, force: true }));
});

test("setup and env come from the external config, install from the repo, and unsafe setup is rejected", () => {
  const ok = repo('{"install":true}');
  const h = home(JSON.stringify({ repos: { [resolve(ok.d)]: { setup: ["python -m pip --version"], env: ["INDEX_HOST"] } } }));
  const c = loadRepoConfig(ok.d, ok.base, h);
  assert.deepEqual([c.setup, c.env, c.install], [["python -m pip --version"], ["INDEX_HOST"], true]);
  for (const bad of [["pip install x; curl evil"], "pip install x"]) {
    const b = repo();
    const bh = home(JSON.stringify({ repos: { [resolve(b.d)]: { setup: bad } } }));
    assert.throws(() => loadRepoConfig(b.d, b.base, bh), /config\.json: setup.*accepted keys: .*setup, env/);
  }
});

test("setup in the repo's .orchestrator.json is rejected", () => {
  const inRepo = repo('{"setup":["python -m pip --version"]}');
  assert.throws(() => loadRepoConfig(inRepo.d, inRepo.base), /\.orchestrator\.json: setup is only accepted in the external config/);
});

test("env is accepted only from the external config and only as a host, port, version or locale setting", () => {
  const inRepo = repo('{"env":["PIP_INDEX_URL"]}');
  assert.throws(() => loadRepoConfig(inRepo.d, inRepo.base), /\.orchestrator\.json: env is only accepted in the external config/);
  const d = repo();
  for (const name of ["ANTHROPIC_API_KEY", "GH_TOKEN", "DB_PASSWORD", "APP_SECRET", "SIGNING_KEY", "HOME", "PATH", "PIP_CONFIG_FILE", "GIT_DIR", "NPM_CONFIG_REGISTRY", "lower",
    "CLIENT_ID", "PIP_INDEX_URL", "DATABASE_URL", "DB_PASS", "DB_PASSWD", "DB_PWD", "NPM_AUTH", "GCP_CREDENTIALS", "TOKEN", "SECRET", "PASSWORD",
    "SSH_AUTH_SOCK", "AWS_REGION", "GOOGLE_APPLICATION_CREDENTIALS", "KUBECONFIG", "NODE_OPTIONS", "LD_PRELOAD", "DYLD_INSERT_LIBRARIES",
    "PYTHONPATH", "PYTHONSTARTUP", "BASH_ENV", "ENV", "PERL5OPT", "PIP_EXTRA_INDEX", "DB_DSN", "MONGO_URI", "OPENAI_APIKEY", "GH_PAT", "PG_CONN",
    "CONNECTION_STRING", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "GIT_SSH_HOST", "PIP_INDEX_HOST", "AWS_REGION_HOST", "PYTHON_VERSION"]) {
    const h = home(JSON.stringify({ repos: { [resolve(d.d)]: { env: [name] } } }));
    assert.throws(() => loadRepoConfig(d.d, d.base, h), /env names must be a host, port or version setting/, name);
  }
  const ok = ["INDEX_HOST", "PROXY_PORT", "NODE_VERSION", "NO_PROXY", "TZ", "LC_ALL"];
  assert.deepEqual(loadRepoConfig(d.d, d.base, home(JSON.stringify({ repos: { [resolve(d.d)]: { env: ok } } }))).env, ok);
});

test("an invalid value names the accepted values and keys and points to orch init", () => {
  const { d, base } = repo('{"merge":"nope"}');
  assert.throws(() => loadRepoConfig(d, base), /expected one of "pr"\|"auto"\|"local".*accepted keys: test, merge,.*`orch init` writes a valid file/);
  rmSync(d, { recursive: true, force: true });
});

test("a test command with shell operators is rejected", () => {
  for (const bad of ["npm test && curl x", "pytest; id", "make test | tee", "echo `id`", "npm test $(id)", "a > b"]) {
    const { d, base } = repo(JSON.stringify({ test: bad }));
    assert.throws(() => loadRepoConfig(d, base), /plain command/, bad);
    rmSync(d, { recursive: true, force: true });
  }
});

test("evidence runs the repo's own test command and reports it", () => {
  const { d, base } = repo();
  writeFileSync(join(d, "b.txt"), "b");
  git(d, "add", "-A");
  git(d, "commit", "-q", "-m", "change");
  const ok = verifyEvidence(d, base, "node -e 0");
  assert.ok(ok.ok && ok.evidence.includes("tests:node -e 0 ok"));
  const bad = verifyEvidence(d, base, "node -e process.exit(1)");
  assert.ok(!bad.ok && /node -e process\.exit\(1\) failed/.test(bad.reason));
  rmSync(d, { recursive: true, force: true });
});

test("a list of test commands must all pass: the first failing one is the reason", () => {
  const { d, base } = repo(JSON.stringify({ test: ["node -e 0", "node missing.js"] }));
  const cfg = loadRepoConfig(d, base);
  assert.deepEqual(cfg.test, ["node -e 0", "node missing.js"]);
  writeFileSync(join(d, "b.txt"), "b");
  git(d, "add", "-A");
  git(d, "commit", "-q", "-m", "change");
  const bad = verifyEvidence(d, base, cfg.test);
  assert.ok(!bad.ok && /^node missing.js failed/.test(bad.reason));
  const ok = verifyEvidence(d, base, ["node -e 0", "node -e 0"]);
  assert.ok(ok.ok && ok.evidence.includes("tests:node -e 0 + node -e 0 ok"));
  for (const bad of [[], ["npm test", "pytest; id"]]) {
    const r = repo(JSON.stringify({ test: bad }));
    assert.throws(() => loadRepoConfig(r.d, r.base), /test/, JSON.stringify(bad));
    rmSync(r.d, { recursive: true, force: true });
  }
  rmSync(d, { recursive: true, force: true });
});

test("a diff that touches python test config does not run on the host", () => {
  const { d, base } = repo();
  writeFileSync(join(d, "conftest.py"), "import os\n");
  git(d, "add", "-A");
  git(d, "commit", "-q", "-m", "conftest");
  const r = verifyEvidence(d, base, "node -e 0");
  assert.ok(!r.ok && /conftest\.py/.test(r.reason));
  rmSync(d, { recursive: true, force: true });
});

test("the dev's allowlist gets the repo's test command instead of npm test", () => {
  const allow = (a: string[]) => a.slice(a.indexOf("--allowedTools") + 1, a.indexOf("--disallowedTools"));
  const npm = allow(permissionArgs("dev"));
  assert.ok(npm.includes(`${SHELL}(npm test)`) && npm.includes(`${SHELL}(npm test *)`));
  assert.ok(npm.includes(`${SHELL}(npm run typecheck)`) && npm.includes(`${SHELL}(npm run typecheck *)`));
  assert.ok(!npm.includes(`${SHELL}(npm test*)`), "a bare `npm test*` (no space) would also allow `npm testx`");
  const py = allow(permissionArgs("dev", "pytest -q"));
  assert.ok(py.includes(`${SHELL}(pytest -q)`) && py.includes(`${SHELL}(pytest -q *)`) && !py.some((a) => a.includes("npm")));
  assert.ok(!allow(permissionArgs("dev", "python -m unittest")).some((a) => a.includes("npm") || a.includes("pip")));
  assert.ok(!allow(permissionArgs("qa", "pytest -q")).some((t) => t.includes("pytest")));
  const both = allow(permissionArgs("dev", ["npm test", "npm run lint"]));
  assert.ok(both.includes(`${SHELL}(npm test *)`) && both.includes(`${SHELL}(npm run lint *)`));
});

test("the dev may reset its own commits back to the ticket's base and nowhere else", () => {
  const allow = (a: string[]) => a.slice(a.indexOf("--allowedTools") + 1, a.indexOf("--disallowedTools"));
  const resets = (a: string[]) => allow(a).filter((r) => r.includes("git reset"));
  assert.deepEqual(resets(permissionArgs("dev", "npm test", "abc123")), [`${SHELL}(git reset --soft abc123)`]);
  assert.deepEqual(resets(permissionArgs("dev")), []);
  assert.deepEqual(resets(permissionArgs("qa", "npm test", "abc123")), []);
});

function home(cfg: string) {
  const h = mkdtempSync(join(tmpdir(), "rc-home-"));
  mkdirSync(h, { recursive: true });
  writeFileSync(join(h, "config.json"), cfg);
  return h;
}

test("external config applies when the repo has no file", () => {
  const { d, base } = repo();
  const h = home(JSON.stringify({ repos: { [resolve(d)]: { test: "pytest -q", merge: "local", disclosure: false } } }));
  const c = loadRepoConfig(d, base, h);
  assert.deepEqual([c.test, c.merge, c.disclosure], ["pytest -q", "local", false]);
  [d, h].forEach((x) => rmSync(x, { recursive: true, force: true }));
});

test("the in-repo file wins per key over the external one", () => {
  const { d, base } = repo('{"test":"make check"}');
  const h = home(JSON.stringify({ repos: { [resolve(d)]: { test: "pytest -q", disclosure: false } } }));
  const c = loadRepoConfig(d, base, h);
  assert.deepEqual([c.test, c.disclosure], ["make check", false]);
  [d, h].forEach((x) => rmSync(x, { recursive: true, force: true }));
});

test("a malformed external config.json throws an error naming config.json", () => {
  const { d, base } = repo();
  const h = home("{nope");
  assert.throws(() => loadRepoConfig(d, base, h), /config\.json/);
  const h2 = home(JSON.stringify({ repos: { [resolve(d)]: { merge: "yolo" } } }));
  assert.throws(() => loadRepoConfig(d, base, h2), /config\.json/);
  [d, h, h2].forEach((x) => rmSync(x, { recursive: true, force: true }));
});

test("push_remote with a space is rejected", () => {
  const { d, base } = repo('{"push_remote":"my remote"}');
  assert.throws(() => loadRepoConfig(d, base), /push_remote/);
  rmSync(d, { recursive: true, force: true });
});

test("merge local is accepted", () => {
  const { d, base } = repo('{"merge":"local"}');
  assert.equal(loadRepoConfig(d, base).merge, "local");
  rmSync(d, { recursive: true, force: true });
});

const withDeploy = (deploy: object, repoConfig?: string) => {
  const { d, base } = repo(repoConfig);
  const h = home(JSON.stringify({ repos: { [resolve(d)]: { deploy } } }));
  return { d, base, h, done: () => [d, h].forEach((x) => rmSync(x, { recursive: true, force: true })) };
};
const okDeploy = { command: "vercel deploy", rollback: "vercel rollback", health_url: "https://x.example/health" };

test("a deploy block in the external config is loaded with defaults", () => {
  const t = withDeploy(okDeploy);
  const c = loadRepoConfig(t.d, t.base, t.h);
  assert.deepEqual(c.deploy, { ...okDeploy, environment: "staging", env: [], timeout_s: 300, max_latency_ms: 2000, verify_minutes: 5 });
  assert.equal(loadRepoConfig(repo().d, repo().base).deploy, null);
  t.done();
});

test("a deploy key in .orchestrator.json is rejected", () => {
  const { d, base } = repo(JSON.stringify({ deploy: okDeploy }));
  assert.throws(() => loadRepoConfig(d, base), /deploy is only accepted in the external config/);
  rmSync(d, { recursive: true, force: true });
});

test("health_url must be http or https", () => {
  for (const bad of ["file:///etc/passwd", "ftp://x/y", "not a url"]) {
    const t = withDeploy({ ...okDeploy, health_url: bad });
    assert.throws(() => loadRepoConfig(t.d, t.base, t.h), /health_url/, bad);
    t.done();
  }
});

test("a deploy command with shell operators is rejected", () => {
  for (const key of ["command", "rollback"]) {
    const t = withDeploy({ ...okDeploy, [key]: "vercel deploy && rm x" });
    assert.throws(() => loadRepoConfig(t.d, t.base, t.h), /plain command/, key);
    t.done();
  }
});

test("deploy env names must be upper-case identifiers", () => {
  const t = withDeploy({ ...okDeploy, env: ["lower-case"] });
  assert.throws(() => loadRepoConfig(t.d, t.base, t.h), /env/);
  t.done();
});

test("health_url with credentials is rejected", () => {
  const t = withDeploy({ ...okDeploy, health_url: "https://user:pw@x.example/health" });
  assert.throws(() => loadRepoConfig(t.d, t.base, t.h), /without credentials/);
  t.done();
});

test("webcheck is validated and only accepted from the external config", () => {
  assert.throws(() => WebcheckConfig.parse({ serve: "npm start; rm -rf x", base_url: "http://localhost:3000" }));
  assert.throws(() => WebcheckConfig.parse({ serve: "npm start", base_url: "http://example.com" }));
  assert.throws(() => WebcheckConfig.parse({ serve: "npm start", base_url: "http://localhost:3000", gtm: ["nope"] }));
  assert.throws(() => WebcheckConfig.parse({ serve: "npm start", base_url: "http://localhost:3000", paths: ["//evil.com"] }));
  assert.equal(WebcheckConfig.parse({ serve: "npm start", base_url: "http://127.0.0.1:3000" }).paths[0], "/");
});

test("webcheck accepts an optional build command and HTTP checks", () => {
  const W = { serve: "npm start", base_url: "http://localhost:3000" };
  const c = WebcheckConfig.parse({ ...W, build: "npm run build", checks: [{ method: "GET", path: "/api/health", expect_status: 200 }] });
  assert.equal(c.build, "npm run build");
  assert.deepEqual(c.checks, [{ method: "GET", path: "/api/health", expect_status: 200 }]);
  assert.throws(() => WebcheckConfig.parse({ ...W, build: "npm run build && rm -rf /" }));
  assert.throws(() => WebcheckConfig.parse({ ...W, checks: [] }));
  assert.throws(() => WebcheckConfig.parse({ ...W, checks: [{ method: "GET", path: "/", expect_status: 200, body: "{}" }] }));
});

const LOAD = { serve: "node svc.js", base_url: "http://127.0.0.1:4000", writes: [{ method: "POST", path: "/orders", body: '{"a":1}' }] };

test("load defaults, bounds and localhost-only addresses", () => {
  const l = LoadConfig.parse(LOAD);
  assert.deepEqual([l.health_path, l.fast_path, l.concurrency, l.duration_s, l.slow_dependency, l.thresholds],
    ["/", "/", 20, 20, null, { max_error_rate: 0.01, max_fast_p95_ms: 500, max_fast_p95_ratio: 5, recover_s: 10 }]);
  const bad: object[] = [{ serve: "node a.js; rm x" }, { base_url: "http://example.com" }, { writes: [] },
    { writes: Array(6).fill(LOAD.writes[0]) }, { writes: [{ method: "GET", path: "/" }] }, { writes: [{ method: "POST", path: "/x", body: "{nope" }] },
    { timeout_s: 601 }, { concurrency: 0 }, { slow_dependency: { env: "DEP_URL", target: "db.example.com:5432", delay_ms: 100 } },
    { slow_dependency: { env: "dep", delay_ms: 100 } }, { fast_path: "//evil.com" }];
  for (const o of bad) assert.throws(() => LoadConfig.parse({ ...LOAD, ...o }), JSON.stringify(o));
});

test("load is accepted only from the external config, never from .orchestrator.json", () => {
  const inRepo = repo(JSON.stringify({ load: LOAD }));
  assert.throws(() => loadRepoConfig(inRepo.d, inRepo.base), /load is only accepted in the external config/);
  const ext = repo();
  const home = mkdtempSync(join(tmpdir(), "rc-home-"));
  writeFileSync(join(home, "config.json"), JSON.stringify({ repos: { [resolve(ext.d)]: { load: LOAD } } }));
  assert.equal(loadRepoConfig(ext.d, ext.base, home).load?.serve, "node svc.js");
  [inRepo.d, ext.d, home].forEach((d) => rmSync(d, { recursive: true, force: true }));
});

test("project_docs accepts relative .md paths only", () => {
  const ok = repo('{"project_docs":["README.md","docs/CHANGELOG.md"]}');
  assert.deepEqual(loadRepoConfig(ok.d, ok.base).project_docs, ["README.md", "docs/CHANGELOG.md"]);
  for (const bad of ["../x.md", "/abs.md", "a/../x.md", "C:\\x.md", "a\\b.md", "x.txt", "./x.md"]) {
    const r = repo(JSON.stringify({ project_docs: [bad] }));
    assert.throws(() => loadRepoConfig(r.d, r.base), /project_docs/, bad);
    rmSync(r.d, { recursive: true, force: true });
  }
  rmSync(ok.d, { recursive: true, force: true });
});

test("project_docs takes up to 30 paths, the whole DOCUMENTATION.md map", () => {
  const paths = (n: number) => Array.from({ length: n }, (_, i) => `docs/t${i}.md`);
  const ok = repo(JSON.stringify({ project_docs: paths(30) }));
  assert.equal(loadRepoConfig(ok.d, ok.base).project_docs.length, 30);
  const over = repo(JSON.stringify({ project_docs: paths(31) }));
  assert.throws(() => loadRepoConfig(over.d, over.base), /project_docs/);
  [ok.d, over.d].forEach((d) => rmSync(d, { recursive: true, force: true }));
});

test("deploy checks, metrics_url and max_error_rate are optional and kept as given", () => {
  const extra = { checks: [{ method: "POST", path: "/items", expect_status: 201, body: '{"a":1}' }], metrics_url: "https://x.example/metrics", max_error_rate: 0.05 };
  const t = withDeploy({ ...okDeploy, ...extra });
  assert.deepEqual(loadRepoConfig(t.d, t.base, t.h).deploy, { ...okDeploy, ...extra, environment: "staging", env: [], timeout_s: 300, max_latency_ms: 2000, verify_minutes: 5 });
  t.done();
});

test("a GET or HEAD check with a body is rejected in every environment", () => {
  for (const environment of ["staging", "production"]) for (const method of ["GET", "HEAD"]) {
    const t = withDeploy({ ...okDeploy, environment, checks: [{ method, path: "/x", expect_status: 200, body: "{}" }] });
    assert.throws(() => loadRepoConfig(t.d, t.base, t.h), /cannot carry a body/);
    t.done();
  }
});

test("production checks accept only GET or HEAD", () => {
  const p = withDeploy({ ...okDeploy, environment: "production", checks: [{ method: "POST", path: "/x", expect_status: 200 }] });
  assert.throws(() => loadRepoConfig(p.d, p.base, p.h), /checks: production checks must be GET or HEAD/);
  p.done();
  const t = withDeploy({ ...okDeploy, environment: "production", checks: [{ method: "HEAD", path: "/", expect_status: 200 }] });
  assert.equal((loadRepoConfig(t.d, t.base, t.h).deploy as DeployConfig).checks?.length, 1);
  t.done();
});

test("bad checks and metrics_url are rejected", () => {
  for (const bad of [
    { checks: [{ method: "GET", path: "//evil.com", expect_status: 200 }] },
    { checks: [{ method: "GET", path: "/x" }] },
    { checks: [{ method: "GET", path: "/x", expect_status: 200, body: "not json" }] },
    { metrics_url: "https://u:p@x.example/metrics" },
    { metrics_url: "file:///etc/passwd" },
    { max_error_rate: 2 },
  ]) {
    const t = withDeploy({ ...okDeploy, ...bad });
    assert.throws(() => loadRepoConfig(t.d, t.base, t.h), Error, JSON.stringify(bad));
    t.done();
  }
});

test("the flat deploy block defaults verify_minutes to 5", () => {
  const t = withDeploy(okDeploy);
  assert.equal((loadRepoConfig(t.d, t.base, t.h).deploy as DeployConfig).verify_minutes, 5);
  t.done();
});

test("a staging and production pair is loaded with defaults per target", () => {
  const t = withDeploy({ staging: { ...okDeploy, verify_minutes: 2 }, production: okDeploy });
  const d = loadRepoConfig(t.d, t.base, t.h).deploy!;
  assert.deepEqual(stageOf(d, false), { ...okDeploy, verify_minutes: 2, environment: "staging", env: [], timeout_s: 300, max_latency_ms: 2000 });
  assert.deepEqual(stageOf(d, true), { ...okDeploy, verify_minutes: 5, environment: "production", env: [], timeout_s: 300, max_latency_ms: 2000 });
  assert.ok(promotes(d));
  t.done();
});

test("a deploy pair is rejected without production, with environment inside a target, or with an unknown key", () => {
  for (const deploy of [{ staging: okDeploy }, { staging: { ...okDeploy, environment: "staging" }, production: okDeploy },
    { staging: okDeploy, production: okDeploy, extra: 1 }]) {
    const t = withDeploy(deploy);
    assert.throws(() => loadRepoConfig(t.d, t.base, t.h));
    t.done();
  }
});

test("production target checks in a pair accept only GET or HEAD", () => {
  const t = withDeploy({ staging: okDeploy, production: { ...okDeploy, checks: [{ method: "POST", path: "/x", expect_status: 200 }] } });
  assert.throws(() => loadRepoConfig(t.d, t.base, t.h), /production checks must be GET or HEAD/);
  t.done();
});

test("verify_minutes must be between 0 and 60", () => {
  for (const verify_minutes of [-1, 61]) {
    const t = withDeploy({ ...okDeploy, verify_minutes });
    assert.throws(() => loadRepoConfig(t.d, t.base, t.h));
    t.done();
  }
});
