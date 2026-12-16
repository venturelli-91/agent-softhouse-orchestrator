// Conducts one idea: plan once, then each backlog line through the graph, answering its pauses by policy.
// Everything that touches the world comes in as `Deps`, so the whole flow is tested without a model or GitHub.
import { DONE } from "../ticket-store.ts";
import { asOwner, OWNER, ownerCriteria, type T } from "../ticket.ts";
import type { Issue, Said } from "./inbox.ts";
import { BacklogLine, type Plan, requestOf } from "./kickoff.ts";
import { decide, LIMIT, ownerAnswer, type Pause } from "./policy.ts";

export type IdeaState = {
  slug: string;
  dir: string;
  created: boolean;
  plan: Plan;
  at: number; // backlog line in progress
  held: string; // what waits for the owner: a pause type, or start, error, loop, merge, incident; "" when nothing
  seen: string; // date of the last owner comment already used
  note?: string; // what the owner asked that no ticket has received yet; the ticket under way takes it at its next step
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
    decisions.length ? `**Decidi por você** (comente se quiser mudar):\n${bullets(decisions.map((d) => `${d.title} → **${d.decision}**. ${d.why}`))}` : "",
    scope_out.length ? `**Ficou de fora:**\n${bullets(scope_out)}` : "",
  ].filter(Boolean).join("\n\n");
}

// Settings of the orchestrator, not of the app: the dev cannot change them, so they are answered here. `app:` forces the dev.
const ABOUT_ORCH = /\b(TOKEN_CAP_DAILY|TOKEN_BUDGET_TICKET|AUTO_MINUTES)\b|limite (diário |di[aá]rio )?de tokens|or[cç]amento de tokens|tokens? (cap|budget)\b/i;
const WHERE = "Isso é configuração do orquestrador, não do app, então não mandei ao dev. Mude no workflow do `orch-inbox`, em `env:` do passo **Work**: " +
  "`TOKEN_BUDGET_TICKET` (tokens por tarefa verificada de uma entrega), `TOKEN_CAP_DAILY` (tokens em 24 h) ou `AUTO_MINUTES` (minutos por execução). " +
  "Veja `orchestrator/docs/18-autonomous-setup.md`. Se era um pedido para o app, escreva de novo começando com `app:`.";
const cell = (s: string) => s.replace(/\s+/g, " ").replace(/\|/g, "\\|").trim();

// Each instruction of the owner next to the commit and the tests that prove it.
function obeyed(t: T) {
  const asked = ownerCriteria(t.criteria);
  if (!asked.length) return "";
  const commit = t.evidence.find((e) => e.startsWith("commit:"))?.slice(7) ?? "";
  const rows = asked.map((c) => {
    const tests = t.criteria_tests.filter((l) => l.criterion.trim() === c.trim()).map((l) => cell(l.test));
    return `| ${cell(c.slice(OWNER.length))} | ${commit} | ${tests.join("<br>") || "sem prova"} |`;
  });
  return `| Você pediu | Commit | Teste que prova |\n|---|---|---|\n${rows.join("\n")}`;
}

const choices = (p: Pause) => bullets((p.decisions ?? []).map((x) => `${x.title} → **${x.decision}**. ${x.why}`));

const FOLLOW_UP = "Ajuste pedido: ";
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
  let cancel = false;
  // Comments arrive joined: each paragraph is routed on its own, so a setting does not take the rest of the message with it.
  const instruct = (text: string) => {
    const parts = text.replace(/^CEO: (?=abort:)/i, "").split(/\n\s*\n/).map((p) => p.trim()).filter((p) => p && !["approve", "abort"].includes(ownerAnswer(p, "approval")));
    const orch = parts.filter((p) => ABOUT_ORCH.test(p) && !/^app:/i.test(p));
    if (orch.length) d.say(WHERE);
    const rest = parts.filter((p) => !orch.includes(p)).map((p) => p.replace(/^app:\s*/i, ""));
    state.note = [state.note, ...rest].filter(Boolean).join("\n\n");
  };
  // A delivery that already ended cannot take the instruction: it becomes the delivery right after it.
  const followUp = (name: string) => {
    const text = state.note ?? "";
    state.note = "";
    const title = `${FOLLOW_UP}${cell(text).slice(0, 80)}`;
    let at = state.at + 1;
    while (state.plan.backlog[at]?.title.startsWith(FOLLOW_UP)) at++;
    state.plan.backlog.splice(at, 0, BacklogLine.parse({ title, request: `The owner asked for this change on top of "${name}":\n\n${text}`, criteria: [asOwner(text)] }));
    d.save(state);
    return `**${name}** já tinha terminado, então o seu pedido virou a entrega ${at + 1}: **${title}**`;
  };
  // Uses the reply up: from the next save on it is not read again.
  const take = (type: string) => {
    const a = ownerAnswer(reply, type);
    reply = "";
    state.seen = said.at;
    return a;
  };
  if (known && said.note) {
    instruct(said.note);
    state.seen = said.noteAt;
    d.save(state);
  }
  if (reply && !state.held) {
    const a = take("approval");
    if (a === "abort") cancel = true;
    else instruct(a);
    d.save(state);
  }

  while (state.at < state.plan.backlog.length) {
    const line = state.plan.backlog[state.at];
    const name = `${state.at + 1}/${state.plan.backlog.length} ${line.title}`;
    const id = `I${issue.number}-${state.at + 1}`;
    let cur = await d.load(id);
    const resumed = !!cur;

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
      instruct(a);
      return wait("merge", `${state.note ? `${followUp(name)}, que começa depois do merge. ` : ""}**${name}** ainda espera o seu merge: ${cur ? prOf(cur.ticket) : ""}`);
    }
    if (state.held === "incident") {
      if (!reply) return "waiting";
      const a = take("approval");
      if (a !== "abort") instruct(a);
      if (state.note) d.say(followUp(name));
      next(`Seguindo depois de **${name}**.`);
      continue;
    }
    if (!cur) {
      if (state.held && !reply) return "waiting";
      if (d.late()) return "later";
      if (state.held) {
        const a = take("approval");
        if (a === "abort") cancel = true;
        else instruct(a);
      }
      if (cancel) {
        cancel = false;
        next(`Pulei **${name}**, como você pediu.`);
        continue;
      }
      d.sync(state);
      state.held = "";
      const request = requestOf(line, state.plan.backlog) + (state.note ? `\n\nNote from the CEO, which wins over the text above:\n${state.note}` : "");
      const owned = [...ownerCriteria(line.criteria).map((c) => c.slice(OWNER.length)), ...(state.note ? [state.note] : [])];
      const r = d.orch("run", request, "--repo", state.dir, "--id", id, ...owned.flatMap((c) => ["--criteria", c]));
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
        if (!cancel) instruct(a);
        state.held = "";
      }
      let args: string[];
      let gave = "";
      if (!cur.pending) args = ["continue", id];
      else if (cancel) {
        args = ["approve", id, "abort"];
        cancel = false;
      } else if (state.held) {
        const merged = cur.pending.type === "approval" && d.prMerged(cur.ticket);
        if (!reply && !merged) return "waiting";
        const a = merged ? "approve" : take(cur.pending.type);
        // The code is already merged: an instruction here cannot change it, so it becomes the next delivery and production still waits.
        if (cur.pending.type === "promote" && !["approve", "abort"].includes(a)) {
          instruct(a);
          if (state.note) d.say(`${followUp(name)}. A produção ainda espera o seu \`ok\` para **${name}**.`);
          d.save(state);
          return "waiting";
        }
        args = ["approve", id, a];
        state.held = "";
      } else if (state.note && cur.ticket.criteria.length && !["promote", "discovery"].includes(cur.pending.type)) {
        // Before any default: the owner's instruction goes to this ticket now, and the ceo node makes it a criterion.
        gave = state.note;
        args = ["approve", id, ownerAnswer(gave, cur.pending.type)];
      } else {
        const key = `${id}:${cur.ticket.failed_node}`;
        const risks = d.risks(cur.ticket);
        let v = decide(cur.pending, { risks, live: d.live(state), retried: state.retried.includes(key), failedNode: cur.ticket.status === "escalated" && !!cur.ticket.failed_node });
        // The limit that stopped an earlier run may be over: try once per run. If it is not, the command refuses and this run ends.
        if (v.do === "later" && resumed && step === 0) v = { do: "answer", answer: "retry" };
        if (v.do === "later") return "later";
        if (v.do === "hold") {
          const pr = prOf(cur.ticket);
          const spec = cur.pending.decisions?.length && `**Decisões da spec:**\n${choices(cur.pending)}`;
          return wait(cur.pending.type, [`**${name}** espera você.`, `**Motivo:** ${v.why}`, spec, pr && `**PR:** ${pr}`, cur.ticket.explanation, HOW].filter(Boolean).join("\n\n"));
        }
        if (v.answer === "retry" && !LIMIT.test(cur.pending.reason ?? "")) state.retried.push(key);
        if (cur.pending.questions?.length)
          d.say(`**${name}**: segui com estas respostas. Comente se quiser mudar.\n\n${bullets(cur.pending.questions.map((q) => `${q.question} → **${q.default}**`))}`);
        if (cur.pending.decisions?.length) d.say(`**${name}**: a spec decidiu assim. Comente se quiser mudar.\n\n${choices(cur.pending)}`);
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
      if (gave) {
        state.note = "";
        d.save(state);
        d.say(`Mandei o seu pedido agora para **${name}**, como critério obrigatório com teste: ${cell(gave)}`);
      }
      cur = after;
    }

    cancel = false;
    if (state.note) d.say(followUp(name));
    const t = cur.ticket;
    const pr = prOf(t);
    const proof = obeyed(t);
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
      return wait("merge", [`**${name}** está pronta e revisada: ${pr}`, proof, "Este repositório está configurado para o merge ficar com você. Faça o merge e eu sigo para a próxima."].filter(Boolean).join("\n\n"));
    else next([`Entreguei **${name}**.`, pr && `**PR:** ${pr}`, t.explanation, proof, /^deploy/.test(t.summary) ? `**Deploy:** ${t.summary}` : ""].filter(Boolean).join("\n\n"));
  }
  d.say("Terminei esta ideia. Para mudar ou acrescentar algo, abra outra issue apontando para o mesmo repositório.");
  d.finish();
  return "done";
}
