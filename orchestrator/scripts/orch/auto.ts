// `orch auto`: works through the open ideas of the inbox repo, unattended. One process, one idea at a time.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseIdea } from "../../src/auto/idea.ts";
import { finish, ownerOf, queue, replies, say } from "../../src/auto/inbox.ts";
import { kickoff } from "../../src/auto/kickoff.ts";
import { appGh, clone, exists, isLive, publishNew, scaffold, sync } from "../../src/auto/repo.ts";
import { newDependencies, riskReasons } from "../../src/auto/risk.ts";
import { conduct, type IdeaState } from "../../src/auto/run.ts";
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
  return riskReasons(t.flags, files, added);
}

// Settings of one app: ours first, then what the owner wrote for it in the inbox repo's config.json. The app's own .orchestrator.json wins over both.
function configure(home: string, dir: string, slug: string, own: Record<string, object>) {
  const mine = own[slug.split("/")[1]] ?? {};
  // Both start a server outside the isolated user.
  for (const k of ["webcheck", "load"]) if (k in mine) throw new Error(`${k} is not supported by orch auto yet`);
  const file = join(home, "config.json");
  const all = json(file) ?? {};
  const defaults = { merge: "auto", publisher: "github", install: existsSync(join(dir, "package-lock.json")) };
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
    const known = json(file) as IdeaState | { error: true } | null;
    const said = replies(issue, owner);
    if (known && "error" in known && !said.length) continue;
    const speak = (text: string) => say(inbox, issue.number, text);
    try {
      const outcome = await conduct(issue, known && !("error" in known) ? known : null, known && !("error" in known) ? said : [], {
        say: speak,
        finish: () => finish(inbox, issue.number),
        save: (s) => writeFileSync(file, JSON.stringify(s, null, 1)),
        start: async () => {
          const idea = parseIdea(issue, owner, said);
          const apps = join(workRoot(), "apps");
          if (idea.repo) {
            const slug = `${owner}/${idea.repo}`;
            if (!exists(slug)) throw new Error(`não encontrei o repositório ${slug}`);
            const at = join(apps, idea.repo);
            clone(slug, at);
            sync(at);
            const plan = await kickoff(idea, at, false);
            return { slug, dir: at, created: false, plan, at: 0, held: "", retried: [] };
          }
          // An empty folder: the planner must not read the other apps.
          const empty = join(workRoot(), "empty");
          mkdirSync(empty, { recursive: true });
          const plan = await kickoff(idea, empty, true);
          let name = plan.name;
          for (let n = 2; exists(`${owner}/${name}`) || existsSync(join(apps, name)); n++) name = `${plan.name}-${n}`;
          const at = join(apps, name);
          scaffold(at, idea, { ...plan, name });
          publishNew(`${owner}/${name}`, at, idea.visibility);
          return { slug: `${owner}/${name}`, dir: at, created: true, plan: { ...plan, name }, at: 0, held: "", retried: [] };
        },
        sync: (s) => {
          sync(s.dir);
          configure(c.home, s.dir, s.slug, own);
        },
        orch: (...args) => {
          const r = spawnSync(process.execPath, [...process.execArgv, join(import.meta.dirname, "..", "orch.ts"), ...args], { encoding: "utf8", env: { ...process.env, ORCH_AUTO: "1" }, maxBuffer: 64 * 1024 * 1024 });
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
      if (!known) writeFileSync(file, JSON.stringify({ error: true }));
      const text = known && !("error" in known)
        ? `Parei por um erro e tento de novo na próxima execução: ${(e as Error).message.slice(0, 600)}`
        : `Não consegui seguir: ${(e as Error).message.slice(0, 600)}\n\nCorrija a issue, se for o caso, e comente aqui para eu tentar de novo.`;
      if (!issue.comments.at(-1)?.body.startsWith(text)) speak(text);
    }
  }
}
