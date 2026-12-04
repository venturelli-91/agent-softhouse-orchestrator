import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { orchHome } from "./daily-cap.ts";
import { commandEnv, maskEnv, runPlain } from "./deploy.ts";
import { safeGit } from "./git-safe.ts";
import { checkConfig, guarded, log } from "./graph-kit.ts";
import { repoOf, verifyTicket } from "./guardrails.ts";
import { killTree, spawnServe } from "./platform.ts";
import { loadRepoConfig, type WebcheckConfig } from "./repo-config.ts";
import { httpProbe } from "./probe.ts";
import { NodeFailure } from "./run-agent.ts";
import { UI_SPECIALTIES } from "./specialties.ts";
import { type T } from "./ticket.ts";
import { evaluate, type WebReport } from "./webcheck-evaluate.ts";

export type Collected = { pages: WebReport[]; problems: string[] };
export type Collector = (cfg: WebcheckConfig, cwd: string, ctx: { id: string; sha: string }, browse: boolean) => Promise<Collected>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Infrastructure problem (no Playwright, no Chromium): the check cannot run, the ticket goes on with a warning.
export class InfraError extends Error {}
// The ticket's own app misbehaves (serve dies, never answers, page will not load): that is a finding for the dev, not a skip.
export class AppFailure extends Error {}

export const answers = (url: string) => fetch(url, { signal: AbortSignal.timeout(2000) }).then((r) => r.status < 500, () => false);

export async function waitUp(url: string, deadline: number, exited: () => string | undefined): Promise<void> {
  for (;;) {
    const why = exited();
    if (why) throw new AppFailure(`the serve command exited before the app answered${why === "exit" ? "" : `: ${why}`}`);
    if (await answers(url)) return;
    if (Date.now() > deadline) throw new AppFailure(`the app did not answer on ${url} in time`);
    await sleep(500);
  }
}

// Runs in the page after load: buffered observers replay what already happened. INP needs real interaction, so it stays unset here.
const VITALS = () =>
  new Promise<{ lcp_ms?: number; cls?: number }>((done) => {
    let lcp: number | undefined;
    let cls = 0;
    new PerformanceObserver((l) => l.getEntries().forEach((e) => (lcp = e.startTime))).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!(e as unknown as { hadRecentInput: boolean }).hadRecentInput) cls += (e as unknown as { value: number }).value; })).observe({ type: "layout-shift", buffered: true });
    setTimeout(() => done({ lcp_ms: lcp, cls }), 1000);
  });

// Runs the build in the worktree; anything it leaves that git does not ignore is a finding, and the tree is put back.
function build(cfg: WebcheckConfig, cwd: string, ctx: { id: string; sha: string }): string[] {
  const dirty = () => safeGit(cwd, "status", "--porcelain", "--untracked-files=all");
  if (dirty()) throw new NodeFailure("the worktree has uncommitted changes before the webcheck build");
  let failed: Error | undefined;
  try {
    runPlain(cfg.build!, cwd, cfg.env, cfg.timeout_s, { ...ctx, previous: "" }, { NODE_ENV: "production" });
  } catch (e) {
    failed = e as Error;
  }
  // Restored even after a failed build, so the dev never sees the build's edits as its own partial work.
  const left = dirty();
  if (left) {
    safeGit(cwd, "checkout", "--", ".");
    safeGit(cwd, "clean", "-fdq");
  }
  if (failed) throw new AppFailure(`build failed: ${failed.message}`);
  if (!left) return [];
  const paths = left.split("\n").slice(0, 10).map((l) => l.slice(3)).join(", ");
  return [`build left files git does not ignore: ${paths} (commit them or add them to .gitignore)`];
}

// ponytail: one Chromium page per path, cold cache, desktop viewport; no throttling and no interaction, so there is no INP.
async function visit(chromium: typeof import("playwright").chromium, cfg: WebcheckConfig, problems: string[]): Promise<WebReport[]> {
  const browser = await chromium.launch().catch((e: Error) => {
    throw new InfraError(`chromium cannot start (${e.message.split("\n")[0]})`);
  });
  try {
    const out: WebReport[] = [];
    for (const path of cfg.paths) {
      const page = await browser.newPage();
      const r: WebReport = { url: new URL(path, cfg.base_url).href, vitals: {}, requests: [], dataLayer: [], consoleErrors: [] };
      page.on("request", (q) => r.requests.push(q.url()));
      page.on("console", (m) => m.type() === "error" && r.consoleErrors.push(m.text()));
      const res = await page.goto(r.url, { waitUntil: "load", timeout: cfg.timeout_s * 1000 }).catch((e: Error) => {
        throw new AppFailure(`${r.url} did not load: ${e.message.split("\n")[0]}`);
      });
      if (res && res.status() >= 400) problems.push(`http ${res.status()} on ${r.url}`);
      r.vitals = await page.evaluate(VITALS);
      r.dataLayer = await page.evaluate(() => ((window as unknown as { dataLayer?: unknown[] }).dataLayer ?? []).map((x) => JSON.parse(JSON.stringify(x))));
      await page.close();
      out.push(r);
    }
    return out;
  } finally {
    await browser.close();
  }
}

const LOG_LINES = 20;
const LOG_BYTES = 2048;

export const playwrightCollector: Collector = async (cfg, cwd, ctx, browse) => {
  const chromium = browse
    ? (await import("playwright").catch((e: Error) => {
        throw new InfraError(`playwright is not installed (${e.message.split("\n")[0]})`);
      })).chromium
    : undefined;
  // Something already answering on the port would be checked in place of this ticket's app.
  if (await answers(cfg.base_url)) throw new NodeFailure(`${cfg.base_url} already answers: refusing to check a server this run did not start`);
  // Ignored build output (.next/package.json) would fail the next evidence check, which rejects new ignored host files: removed after the run.
  const ignored = () => new Set(safeGit(cwd, "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory").split("\0").filter(Boolean));
  const before = cfg.build ? ignored() : undefined;
  const sweep = () => {
    if (before) for (const p of ignored()) if (!before.has(p)) rmSync(join(cwd, p), { recursive: true, force: true, maxRetries: 5 });
  };
  let problems: string[];
  try {
    problems = cfg.build ? build(cfg, cwd, ctx) : [];
  } catch (e) {
    sweep();
    throw e;
  }
  const env = { ...commandEnv(cfg.env, { ...ctx, previous: "" }), ...(cfg.build && { NODE_ENV: "production" }) };
  const logFile = join(orchHome(), `webcheck-${ctx.id}.log`);
  // The raw log can hold env values: owner-only while it exists, removed once its masked tail is read.
  const fd = openSync(logFile, "w", 0o600);
  const toLog = ((c: string, a: string[], o: object) => spawn(c, a, { ...o, stdio: ["ignore", fd, fd] })) as unknown as typeof spawn;
  const server = spawnServe(cfg.serve, cwd, env, undefined, toLog);
  closeSync(fd);
  let gone: string | undefined;
  server.on("exit", () => (gone ??= "exit"));
  server.on("error", (e) => (gone = e.message));
  // Cleanup never throws: it must not replace the findings or the error it runs after.
  const stop = () => {
    try {
      if (server.pid !== undefined) killTree(server.pid);
    } catch {}
  };
  // Read after stop, so the log is complete.
  const tail = () => {
    let raw = "";
    try {
      raw = readFileSync(logFile, "utf8");
    } catch {}
    rmSync(logFile, { force: true });
    const lines = maskEnv(raw, cfg.env, env).trimEnd().split("\n").slice(-LOG_LINES).join("\n").slice(-LOG_BYTES);
    return lines ? `\nserver log (last lines):\n${lines}` : "";
  };
  let pages: WebReport[];
  try {
    await waitUp(cfg.base_url, Date.now() + cfg.timeout_s * 1000, () => gone);
    for (const c of cfg.checks ?? []) {
      const s = await httpProbe(new URL(c.path, cfg.base_url).href, {
        timeout_ms: 10_000, max_latency_ms: cfg.timeout_s * 1000, method: c.method, body: c.body, expect_status: c.expect_status,
      });
      if (s) problems.push(`${s} on ${c.method} ${c.path}`);
    }
    pages = chromium ? await visit(chromium, cfg, problems) : [];
    // A crash on a request shows up as an unreachable check a moment before the exit event.
    for (let i = 0; i < 20 && problems.length && !gone; i++) await sleep(50);
  } catch (e) {
    stop();
    sweep();
    const log = tail();
    throw e instanceof AppFailure ? new AppFailure(`${e.message}${log}`) : e;
  }
  stop();
  sweep();
  const log = tail();
  // The crash goes first: the node keeps only the first 10 findings, and every check after a crash is just unreachable.
  if (gone) problems.unshift(`the app exited while being checked${log}`);
  else if (problems.length) problems[problems.length - 1] += log;
  return { pages, problems };
};

let collect: Collector = playwrightCollector;
export const setCollector = (c: Collector) => void (collect = c);

// Not an agent: the browser's findings come from code. A UI ticket without a configured webcheck passes with a warning, never silently.
export const webcheck = guarded("webcheck", async (t: T) => {
  // A screen gets the browser; any other ticket runs only the HTTP checks, and only when the repo lists some.
  const browse = UI_SPECIALTIES.has(t.specialty);
  const cfg = t.webcheck_cfg;
  if (!browse && !cfg?.checks) return { status: "publish", history: log(t, "webcheck", "skipped: not a UI ticket") };
  if (!cfg)
    return { status: "publish", docs_warnings: [...t.docs_warnings, "webcheck skipped: no webcheck configured for this repo"], history: log(t, "webcheck", "skipped: not configured") };
  // The app is the ticket's own code and runs on the host: same gates as the deploy and the review, before it starts.
  checkConfig(t);
  const v = t.evidence.length ? verifyTicket(t) : { ok: false as const, reason: "no evidence" };
  if (!v.ok) throw new NodeFailure(`invalid evidence: ${v.reason}`);
  if (!isDeepStrictEqual(loadRepoConfig(t.repo || repoOf(t.worktree), t.base).webcheck, cfg))
    throw new NodeFailure("webcheck settings changed since the ticket started; re-run the ticket");
  let got: Collected = { pages: [], problems: [] };
  let appFailure = "";
  try {
    got = await collect(cfg, t.worktree, { id: t.id, sha: t.base }, browse);
  } catch (e) {
    if (e instanceof InfraError)
      return { status: "publish", docs_warnings: [...t.docs_warnings, `webcheck skipped: ${e.message}`], history: log(t, "webcheck", "skipped: collector cannot run") };
    if (!(e instanceof AppFailure)) throw e instanceof NodeFailure ? e : new NodeFailure(`webcheck: ${(e as Error).message.split("\n")[0]}`);
    appFailure = e.message;
  }
  const findings = [...(appFailure ? [appFailure] : []), ...got.problems, ...got.pages.flatMap((r) => evaluate(r, cfg))];
  if (!findings.length) return { status: "publish", history: log(t, "webcheck", "passed") };
  const comments = findings.slice(0, 10).join("\n");
  return {
    status: "dev_failed",
    revisions: t.revisions + 1,
    summary: comments,
    rejections: [...t.rejections, `webcheck: ${comments}`],
    history: log(t, "webcheck", "rejected"),
  };
});
