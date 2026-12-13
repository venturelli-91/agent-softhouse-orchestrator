// Conducts one idea: plan once, then each backlog line through the graph, answering its pauses by policy.
// Everything that touches the world comes in as `Deps`, so the whole flow is tested without a model or GitHub.
import { DONE } from "../ticket-store.ts";
import type { T } from "../ticket.ts";
import type { Issue, Said } from "./inbox.ts";
import { type Plan, requestOf } from "./kickoff.ts";
import { decide, LIMIT, ownerAnswer, type Pause } from "./policy.ts";

export type IdeaState = {
  slug: string;
  dir: string;
  created: boolean;
  plan: Plan;
  at: number; // backlog line in progress
  held: string; // what waits for the owner: a pause type, or start, error, loop, merge, incident; "" when nothing
  seen: string; // date of the last owner comment already used
  note?: string; // what the owner wrote while nothing waited for them; goes into the next delivery
  approved?: boolean; // the owner already read this plan and said ok
  retried: string[]; // `<ticket>:<node>` that already got the one retry
};
export type Ticketed = { ticket: T; pending?: Pause };
export type Deps = {
  say(text: string): void;
  finish(): void;
  save(s: IdeaState): void;
  start(): Promise<IdeaState>; // kickoff and repository; throws with a message for the owner
  sync(s: IdeaState): void; // checkout at the remote's default branch, settings of the app applied
  orch(...args: string[]): { ok: boolean; out: string };
  load(id: string): Promise<Ticketed | null>;
  risks(t: T): string[];
  live(s: IdeaState): boolean;
  prMerged(t: T): boolean;
  late(): boolean;
};
export type Outcome = "done" | "waiting" | "later";

const MAX_STEPS = 20; // pauses one ticket may go through in a run: a loop must end even if the graph keeps asking
const prOf = (t: T) => t.evidence.find((e) => e.startsWith("pr:") && e !== "pr:none")?.slice(3) ?? "";
const bullets = (items: string[]) => items.map((i) => `- ${i}`).join("\n");

function planned(s: IdeaState) {
  const { decisions, backlog, scope_out } = s.plan;
  if (s.approved) return `${s.created ? "Criei o repositório" : "Vou trabalhar em"} https://github.com/${s.slug}. Comecei pela entrega 1 de ${backlog.length}: **${backlog[0].title}**.`;
  return [
    `${s.created ? "Criei o repositório" : "Vou trabalhar em"} https://github.com/${s.slug}`,
    s.created && s.plan.stack_why ? `**Tecnologia:** ${s.plan.stack_why}` : "",
    `**O que vou entregar, em ordem:**\n${backlog.map((l, i) => `${i + 1}. ${l.title}`).join("\n")}`,
    decisions.length ? `**Decidi por você** (comente se quiser mudar):\n${bullets(decisions.map((d) => `${d.question} → **${d.decision}**. ${d.why}`))}` : "",
    scope_out.length ? `**Ficou de fora:**\n${bullets(scope_out)}` : "",
  ].filter(Boolean).join("\n\n");
}

const HOW = "Responda `ok` para seguir, `cancelar` para desistir desta entrega, ou escreva o que mudar.";

export async function conduct(issue: Issue, known: IdeaState | null, said: Said, d: Deps): Promise<Outcome> {
  let s = known;
  if (!s) {
    s = await d.start();
    s.seen = said.at;
    d.save(s);
    d.say(planned(s));
  }
  const state = s;
  const wait = (type: string, text: string): Outcome => {
    state.held = type;
    d.save(state);
    d.say(text);
    return "waiting";
  };
  const next = (text: string) => {
    state.at++;
    state.held = "";
    d.save(state);
    d.say(text);
  };
  let reply = known ? said.answer : "";
  const addNote = (text: string) => {
    if (text && ownerAnswer(text, "approval") !== "approve") state.note = [state.note, text].filter(Boolean).join("\n\n");
  };
  // Uses the reply up: from the next save on it is not read again.
  const take = (type: string) => {
    const a = ownerAnswer(reply, type);
    reply = "";
    state.seen = said.at;
    return a;
  };
  if (known && said.note) {
    addNote(said.note);
    state.seen = said.noteAt;
    d.save(state);
  }
  if (reply && !state.held) {
    addNote(reply);
    take("approval");
    d.save(state);
    d.say("Anotado. Vale a partir da próxima entrega que eu começar.");
  }

  while (state.at < state.plan.backlog.length) {
    const line = state.plan.backlog[state.at];
    const name = `${state.at + 1}/${state.plan.backlog.length} ${line.title}`;
    const id = `I${issue.number}-${state.at + 1}`;
    let cur = await d.load(id);
    const resumed = !!cur;
    let cancel = false;

    if (state.held === "merge") {
      if (cur && d.prMerged(cur.ticket)) {
        next(`Entrega **${name}** concluída.`);
        continue;
      }
      if (!reply) return "waiting";
      const a = take("approval");
      if (a === "approve" || a === "abort") {
        next(a === "approve" ? `Entrega **${name}** concluída.` : `Deixei **${name}** de lado, como você pediu. O PR continua aberto.`);
        continue;
      }
      addNote(a);
      return wait("merge", `Anotado para a próxima entrega. **${name}** ainda espera o seu merge: ${cur ? prOf(cur.ticket) : ""}`);
    }
    if (state.held === "incident") {
      if (!reply) return "waiting";
      const a = take("approval");
      if (a !== "abort") addNote(a);
      next(`Seguindo depois de **${name}**.`);
      continue;
    }
    if (!cur) {
      if (state.held && !reply) return "waiting";
      if (d.late()) return "later";
      if (state.held) {
        const a = take("approval");
        if (a === "abort") {
          next(`Pulei **${name}**, como você pediu.`);
          continue;
        }
        addNote(a);
      }
      d.sync(state);
      state.held = "";
      const request = requestOf(line) + (state.note ? `\n\nNote from the CEO, which wins over the text above:\n${state.note}` : "");
      const r = d.orch("run", request, "--repo", state.dir, "--id", id);
      cur = await d.load(id);
      if (!cur) {
        if (/daily token cap/.test(r.out)) return "later";
        return wait("start", `Não consegui começar **${name}**:\n\n\`\`\`\n${r.out.trim().slice(-800)}\n\`\`\`\n\nResponda \`ok\` para tentar de novo ou \`cancelar\` para pular.`);
      }
      state.note = "";
      d.save(state);
    }

    for (let step = 0; !DONE.includes(cur.ticket.status); step++) {
      if (step >= MAX_STEPS) return wait("loop", `**${name}** parou depois de ${MAX_STEPS} passos sem terminar. ${HOW}`);
      // The owner answered an error, not the pause the ticket may be at now: that pause is judged and shown on its own.
      if (state.held && state.held !== cur.pending?.type) {
        if (!reply) return "waiting";
        const a = take("approval");
        cancel = a === "abort";
        if (!cancel) addNote(a);
        state.held = "";
      }
      let args: string[];
      if (!cur.pending) args = ["continue", id];
      else if (cancel) {
        args = ["approve", id, "abort"];
        cancel = false;
      } else if (state.held) {
        const merged = cur.pending.type === "approval" && d.prMerged(cur.ticket);
        if (!reply && !merged) return "waiting";
        args = ["approve", id, merged ? "approve" : take(cur.pending.type)];
        state.held = "";
      } else {
        const key = `${id}:${cur.ticket.failed_node}`;
        const risks = d.risks(cur.ticket);
        let v = decide(cur.pending, { risks, live: d.live(state), retried: state.retried.includes(key), failedNode: cur.ticket.status === "escalated" && !!cur.ticket.failed_node });
        // The limit that stopped an earlier run may be over: try once per run. If it is not, the command refuses and this run ends.
        if (v.do === "later" && resumed && step === 0) v = { do: "answer", answer: "retry" };
        if (v.do === "later") return "later";
        if (v.do === "hold") {
          const pr = prOf(cur.ticket);
          return wait(cur.pending.type, [`**${name}** espera você.`, `**Motivo:** ${v.why}`, pr && `**PR:** ${pr}`, cur.ticket.explanation, HOW].filter(Boolean).join("\n\n"));
        }
        if (v.answer === "retry" && !LIMIT.test(cur.pending.reason ?? "")) state.retried.push(key);
        if (cur.pending.questions?.length)
          d.say(`**${name}**: segui com estas respostas. Comente se quiser mudar.\n\n${bullets(cur.pending.questions.map((q) => `${q.question} → **${q.default}**`))}`);
        args = ["approve", id, v.answer];
      }
      d.save(state);
      const before = JSON.stringify([cur.ticket.status, cur.ticket.history.length]);
      const r = d.orch(...args);
      const after = await d.load(id);
      if (!after) return wait("start", `Perdi o estado de **${name}**. ${HOW}`);
      if (!r.ok && before === JSON.stringify([after.ticket.status, after.ticket.history.length])) {
        if (/daily token cap/.test(r.out)) return "later";
        return wait(after.pending?.type ?? "error", `**${name}** parou com um erro:\n\n\`\`\`\n${r.out.trim().slice(-800)}\n\`\`\`\n\n${HOW}`);
      }
      cur = after;
    }

    const t = cur.ticket;
    const pr = prOf(t);
    const incident = /orch rollback ([\w.-]+)/.exec(t.summary)?.[1];
    if (incident) {
      const r = d.orch("rollback", incident);
      return wait("incident", `**${name}** foi publicada, mas a verificação falhou: ${t.summary.split(";")[0]}\n\n` +
        (r.ok ? "Voltei a produção para a versão anterior." : `**O rollback também falhou, veja agora:**\n\n\`\`\`\n${r.out.trim().slice(-600)}\n\`\`\``) +
        `\n\nO código continua na main: ${pr}\n\nResponda \`ok\` para seguir para a próxima entrega, ou abra uma issue com a correção.`);
    }
    if (t.status === "aborted") next(`**${name}** foi cancelada.`);
    else if (t.status === "closed") next(`**${name}** não precisou de mudança. ${t.explanation}`);
    else if (t.merge === "pr" && pr)
      return wait("merge", `**${name}** está pronta e revisada: ${pr}\n\nEste repositório está configurado para o merge ficar com você. Faça o merge e eu sigo para a próxima.`);
    else next([`Entreguei **${name}**.`, pr && `**PR:** ${pr}`, t.explanation, /^deploy/.test(t.summary) ? `**Deploy:** ${t.summary}` : ""].filter(Boolean).join("\n\n"));
  }
  d.say("Terminei esta ideia. Para mudar ou acrescentar algo, abra outra issue apontando para o mesmo repositório.");
  d.finish();
  return "done";
}
