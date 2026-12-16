// `orch auto`: works through the open ideas of the inbox repo, unattended. One process, one idea at a time.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseIdea } from "../../src/auto/idea.ts";
import { finish, ownerOf, queue, replies, RETRY_MARK, say } from "../../src/auto/inbox.ts";
import { askRound, discuss, makePlan, type Talk, translatePlan } from "../../src/auto/discuss.ts";
import { appGh, exists, freshClone, isLive, publishNew, wipe } from "../../src/auto/repo.ts";
import { newDependencies, riskReasons } from "../../src/auto/risk.ts";
import { conduct, type IdeaState } from "../../src/auto/run.ts";
import { LESSONS_LANGUAGE, scaffold } from "../../src/auto/skeleton.ts";
import { dailyCapReached, workRoot } from "../../src/daily-cap.ts";
import { safeGit } from "../../src/guardrails.ts";
import { ticketFile } from "../../src/ticket-store.ts";
import type { T } from "../../src/ticket.ts";
import { type Ctx, die } from "./ctx.ts";

const json = (file: string) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null);
const show = (dir: string, ref: string, file: string) => {
  try {
    return safeGit(dir, "show", `${ref}:${file}`);
  } catch {
    return "";
  }
};

function risksOf(t: T): string[] {
  const head = t.approved_sha || `ticket/${t.id}`;
  const files = safeGit(t.repo, "-c", "core.quotePath=false", "diff", "--name-only", "-z", "--no-renames", t.base, head).split("\0").filter(Boolean);
  const added = files.filter((f) => /(^|\/)package\.json$/.test(f)).flatMap((f) => newDependencies(show(t.repo, t.base, f), show(t.repo, head, f)));
  // The throwaway runner may run these files, so the graph's pause for them is answered alone; what reaches the app still waits.
  return [...riskReasons(t.flags, files, added), ...(t.host_approved.length ? ["files that run code on the machine (scripts, dependencies, CI)"] : [])];
}

// Settings of one app: ours first, then what the owner wrote for it in the inbox repo's config.json. The app's own .orchestrator.json wins over both.
function configure(home: string, dir: string, slug: string, own: Record<string, object>) {
  const mine = own[slug.split("/")[1]] ?? {};
  // Both start a server outside the isolated user.
  for (const k of ["webcheck", "load"]) if (k in mine) throw new Error(`${k} is not supported by orch auto yet`);
  const file = join(home, "config.json");
  const all = json(file) ?? {};
  const defaults = { merge: "auto", publisher: "github", base_repo: slug, lessons: LESSONS_LANGUAGE, specs: true, install: existsSync(join(dir, "package-lock.json")) };
  all.repos = { ...all.repos, [resolve(dir)]: { ...defaults, ...mine } };
  writeFileSync(file, JSON.stringify(all, null, 1));
}

export async function auto(c: Ctx) {
  const inbox = process.env.ORCH_INBOX ?? die("missing env: ORCH_INBOX (owner/name of the private inbox repo)");
  const owner = ownerOf(inbox);
  const stopAt = Date.now() + (Number(process.env.AUTO_MINUTES) || 240) * 60_000;
  const own = (json(process.env.AUTO_CONFIG ?? "") ?? {}) as Record<string, object>;
  const dir = join(c.home, "auto");
  mkdirSync(dir, { recursive: true });

  for (const issue of queue(inbox)) {
    if (dailyCapReached() || Date.now() > stopAt) break;
    const file = join(dir, `${issue.number}.json`);
    type Saved = IdeaState | Talk | { error: true; seen: string };
    const idea = () => {
      const saved = json(file) as Saved | null;
      return saved && "plan" in saved && !("talking" in saved) ? saved : null;
    };
    const talking = () => {
      const saved = json(file) as Saved | null;
      return saved && "talking" in saved ? saved : null;
    };
    const known = idea();
    const talk = talking();
    const said = replies(issue, owner, (json(file) as Saved | null)?.seen);
    if (existsSync(file) && !known && !talk && said.at === (json(file) as Saved).seen) continue;
    const speak = (text: string) => say(inbox, issue.number, text);
    // One folder per idea, so wiping it never touches another idea's ticket.
    const apps = join(workRoot(), "apps", String(issue.number));
    const worktrees = () => {
      const all = join(workRoot(), "worktrees");
      return existsSync(all) ? readdirSync(all).filter((w) => w.startsWith(`I${issue.number}-`)).map((w) => join(all, w)) : [];
    };
    const checkout = (slug: string, at: string) => {
      wipe(...worktrees());
      freshClone(slug, at);
      process.env.ORCH_APP_SLUG = slug;
      configure(c.home, at, slug, own);
    };
    try {
      let agreed: Awaited<ReturnType<typeof discuss>> | null = null;
      if (!known) {
        const asked = talk?.idea ?? parseIdea(issue, owner, [said.note, said.answer].filter(Boolean));
        let ground = "";
        // Cloned only when the conversation really goes on: most runs find no answer yet.
        const read = () => {
          if (ground) return ground;
          if (asked.repo) {
            const slug = `${owner}/${asked.repo}`;
            if (!exists(slug)) throw new Error(`não encontrei o repositório ${slug}`);
            ground = join(apps, asked.repo);
            checkout(slug, ground);
          } else {
            // An empty folder: the planner must not read the other apps.
            ground = join(workRoot(), "empty");
            mkdirSync(ground, { recursive: true });
          }
          return ground;
        };
        agreed = await discuss(asked, talk, said, {
          say: speak,
          save: (t) => writeFileSync(file, JSON.stringify(t, null, 1)),
          ask: (t) => askRound(t, read(), !asked.repo),
          plan: (t, free) => makePlan(t, read(), !asked.repo, free),
          translate: translatePlan,
        });
        if (agreed.do === "cancel") {
          speak("Cancelei esta ideia. Nada foi criado.");
          finish(inbox, issue.number);
          wipe(apps);
        }
        if (agreed.do !== "build") {
          console.log(`#${issue.number}: ${agreed.do}`);
          continue;
        }
      }
      const outcome = await conduct(issue, known, said, {
        say: speak,
        finish: () => {
          finish(inbox, issue.number);
          wipe(apps, ...worktrees());
        },
        save: (s) => writeFileSync(file, JSON.stringify(s, null, 1)),
        start: async () => {
          if (agreed?.do !== "build") throw new Error("no plan to build");
          const { idea, plan, approved } = agreed;
          const state = { at: 0, held: "", seen: "", approved };
          if (idea.repo) {
            const slug = `${owner}/${idea.repo}`;
            const at = join(apps, idea.repo);
            checkout(slug, at);
            return { ...state, slug, dir: at, created: false, plan };
          }
          let name = plan.name;
          for (let n = 2; exists(`${owner}/${name}`); n++) name = `${plan.name}-${n}`;
          const at = join(apps, name);
          await scaffold(at, idea, { ...plan, name });
          publishNew(`${owner}/${name}`, at, idea.visibility);
          return { ...state, slug: `${owner}/${name}`, dir: at, created: true, plan: { ...plan, name } };
        },
        sync: (s) => checkout(s.slug, s.dir),
        orch: (...args) => {
          const r = spawnSync(process.execPath, [...process.execArgv, join(import.meta.dirname, "..", "orch.ts"), ...args], { encoding: "utf8", env: { ...process.env, ORCH_AUTO: "1", ORCH_APP_SLUG: idea()?.slug }, maxBuffer: 64 * 1024 * 1024 });
          const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
          console.log(`orch ${args[0]} ${args[0] === "run" ? "" : args[1]} -> ${r.status}`);
          return { ok: r.status === 0, out };
        },
        load: async (id) => (existsSync(ticketFile(c.home, id)) ? ((await c.load(id)) as never) : null),
        risks: risksOf,
        live: (s) => isLive(s.slug, s.created, !!(own[s.slug.split("/")[1]] as { deploy?: unknown } | undefined)?.deploy),
        prMerged: (t) => {
          const pr = t.evidence.find((e) => e.startsWith("pr:https"))?.slice(3);
          return !!pr && JSON.parse(appGh("pr", "view", pr, "--json", "state")).state === "MERGED";
        },
        late: () => Date.now() > stopAt || !!dailyCapReached(),
      });
      console.log(`#${issue.number}: ${outcome}`);
    } catch (e) {
      // One broken idea must not stop the others; it waits for the owner instead of failing again on every run.
      const limit = /daily token cap|usage limit|hit your .*limit/i.test((e as Error).message);
      console.error(`#${issue.number}: ${(e as Error).message}`);
      if (limit) break;
      // The plan may already be saved: an error after it must not make the idea start over.
      const planned = idea() ?? talking();
      if (!planned) writeFileSync(file, JSON.stringify({ error: true, seen: said.at }));
      const text = planned
        ? `Parei por um erro e tento de novo na próxima execução: ${(e as Error).message.slice(0, 600)}`
        : `Não consegui seguir: ${(e as Error).message.slice(0, 600)}\n\nCorrija a issue, se for o caso, e comente aqui para eu tentar de novo.`;
      if (!issue.comments.at(-1)?.body.startsWith(text)) say(inbox, issue.number, text, planned ? RETRY_MARK : undefined);
    }
  }
  // Out of time, not out of work: the workflow starts the next run at once instead of waiting for the schedule.
  if (Date.now() > stopAt && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "more=true\n");
}
