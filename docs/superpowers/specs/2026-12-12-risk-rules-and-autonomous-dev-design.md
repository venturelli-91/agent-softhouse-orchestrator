# Orquestrador: regras de risco (CTO) + dev autônomo na nuvem

## Context

Hoje o `orch` leva um pedido até o PR, mas só com o PC ligado, um comando digitado e o seu ok em cada passo.
O objetivo é: **você escreve uma ideia numa issue e ele faz o trabalho de dev inteiro** (discovery, PRD, histórias,
repositório, código, testes, PR explicado, merge). Antes disso entram os ajustes do CTO, porque sem a sua
aprovação são os revisores que seguram os defeitos.

São dois projetos, em ordem: **Parte A** (regras de risco), depois **Parte B** (autonomia). Um PR por vez.

### O que você decidiu
- Merge e deploy sozinhos em ticket comum; ticket de risco para no PR e espera você, sem travar os outros.
- Trabalho vem só das suas ideias. Roda no GitHub Actions. Simples, econômico em tokens, documentação fragmentada.

### Abordagens consideradas para a Parte B
| Opção | Troca | Resultado |
|---|---|---|
| GitHub Actions | Sem servidor; exige guardar o estado entre execuções | **Escolhida por você** |
| VPS | Menos código; mensalidade e manutenção suas | Não |
| Agentes de nuvem do Claude direto | Quase sem código; pula as travas do grafo | Descartada |

## Parte A: regras de risco (2 PRs)

**PR A1: evals e prompts**
1. `scripts/eval-review.ts`: cinco defeitos plantados e um diff simples e correto que deve continuar aprovado.
   Os casos têm base própria, em domínios diferentes do feedback que originou as regras. Origem de cada um:
   F1 repetição sem chave cria duplicata; F2 etapa final sem revalidar, e formato oficial aceito pela metade (o
   "sufixo U" era um código válido recusado); F3 entrada inválida vira 500, e proteção aplicada num ponto e
   esquecida no equivalente; F4 escrita com visão antiga desfaz outra, e espera por lock sem limite; F5 papel lido
   do token em vez da fonte atual. Somam-se corrida de escrita e integração sem tempo limite.
   Dois casos `held-out` nunca orientam ajuste: mostram se a regra generaliza. Rejeitar pelo motivo errado é erro.
2. Medição inicial com os modelos do `.env.example` e `--reps 3`; resultado salvo em doc.
3. Prompts em `agents/`: `dev-*` (buscar equivalentes; seguir a especificação oficial nos formatos),
   `code-reviewer` (julgar o diff, mas ler o repo atrás de equivalentes sem a proteção).
   Se o reviewer estourar `TURNS_REVIEWER=6` por ler mais, subir o limite e registrar o custo.

**PR A2: flags, regras e injeção**
1. `src/ticket.ts`: `touches_shared_write` e `touches_multi_step` com `.default(false)`. Teste garante que ticket
   antigo carrega e que o schema enviado ao modelo ainda exige as duas.
2. `src/risk-rules.ts` (novo): um mapa flag -> regra (a tabela do CTO) e uma função que devolve só as ativas.
3. `src/dev-node.ts` e `src/review-nodes.ts`: injetar as regras ativas no dev, no reviewer e no qa.
   `touches_permissions` também aciona o `security`. O dev de `adopt` não recebe regras, pois só faz commit.
4. `src/plan-nodes.ts`: triage e planner recebem o mapa completo (as flags ainda não existem nesse momento) e
   transformam as que marcarem em critérios de aceite. Fonte única: `risk-rules.ts`.
5. `agents/triage.md`, `agents/tech-lead.md`, `agents/qa-automation.md`: marcar as flags; dúvida de negócio vai ao CEO,
   com o porquê registrado; QA reprova regra ativa sem teste no diff, e isso não é "inventar item".
6. Evals: `eval-review.ts` passa as flags pela mesma função de injeção (hoje ele não passa por `review-nodes.ts`);
   `eval-stages.ts` importa `FlagsSchema` em vez da cópia e ganha casos que devem e que não devem marcar as flags novas.
7. Nova medição. **Regra que não melhorar o resultado sai.** Docs: `11-reference.md`, `14-graph.md`, `TEAM.md`.

## Parte B: dev autônomo

```
issue no repo privado orch-inbox -> Actions -> orch auto
  1. kickoff   1 chamada: PRD, histórias, decisões com porquê, backlog (1 linha se for mudança pequena)
  2. repo      clona o existente ou cria o novo
  3. tickets   um por vez, pelo grafo atual
  4. policy    responde às pausas do grafo, ou segura o ticket
  5. comentário na issue: feito, decisões tomadas, o que espera você
```

**Por que um repo `orch-inbox` separado:** o repo do orquestrador é **público**. Issues, estado e código de apps
privados vazariam ali. O inbox é privado e contém só o workflow, o `config.json` dos apps e as issues.

### Peças
| Arquivo | Responsabilidade |
|---|---|
| `scripts/orch/auto.ts` | Comando `orch auto`: lê a fila e conduz uma ideia |
| `src/auto/inbox.ts` | Issues e comentários via `gh`; só os **do dono** valem |
| `src/auto/kickoff.ts` | Chamada única com os prompts `demand-analyst`, `product-manager`, `tech-lead` |
| `src/auto/repo.ts` | `gh repo create`, clone e esqueleto inicial |
| `src/auto/policy.ts` | Pausa do grafo -> resposta ou espera (função pura, sem modelo) |
| `templates/inbox/` | Workflow e config para copiar no `orch-inbox` |

Reaproveita `createWorktree`, `drive`, `FileSaver`, `demand.ts` (decisões), `publish.ts` (merge só com CI verde), `deploy.ts`.

### Regras da policy
| Pausa | Resposta |
|---|---|
| `discovery` | Aceita os padrões e registra cada decisão na issue, para você poder reverter |
| `approval` sem risco | Aprova: merge, deploy se configurado, verificação e rollback automático se degradar |
| `approval` com risco | Segura e comenta o link do PR. Você responde `ok` ou o que mudar, ou faz o merge no GitHub |
| `host_review` | Aprova a execução na máquina temporária; a mudança continua contando para o risco |
| `no_change` | Fecha |
| `escalation` | Um `retry` em falha de nó; depois segura. Limite do plano: continua na próxima execução |

**Risco = flag do triage OU sinal no diff** (migração, auth, dependência nova): schema, permissões, API pública,
integração externa, custo, segurança.
**Exceção proposta:** app criado por ele e que ainda não está no ar não segura por risco, senão quase todo ticket
de um app novo esperaria você. "No ar" = tem deploy configurado ou algum deployment no GitHub. App existente
sempre conta como no ar.

### Repositório novo
- Privado por padrão. Público só se o código achar "público" na sua issue; a escolha não é do modelo.
- v1 cria só na sua stack (Next.js, TypeScript, Tailwind, Biome). Outra stack: ele pergunta na issue.
- O código, não o agente, escreve esqueleto, um teste passando, CI, `.orchestrator.json` e os docs do kickoff.
  Sem isso o `orch run` recusa a base e o merge automático não tem CI para conferir.

### Execução
- Gatilhos: etiqueta `orch`, comentário seu e agendamento a cada 2 horas, que retoma o que parou por limite.
- Uma execução por vez. A fila é lida das issues, então evento perdido não perde trabalho.
- Estado: um arquivo compactado (clones, worktrees, `ORCH_HOME`, sem `node_modules`) salvo como artifact privado,
  mesmo se a execução falhar. Não inicia ticket novo depois de 4 horas, por causa do teto de 6.
- `TOKEN_BUDGET_TICKET` e `TOKEN_CAP_DAILY` continuam valendo. Sem issue, nenhum token é gasto.

### Segurança
- O token do GitHub cria repos e faz merge, e os testes rodam código escrito por agente na mesma máquina. Agentes,
  instalação e testes rodam como **outro usuário do Linux, sem sudo**, que não consegue ler esse token.
- Risco que sobra: o shell do dev enxerga o token do Claude, que ele precisa para funcionar. Se vazar, você revoga.
- `.github/`, `.env` e segredos continuam proibidos para o agente; gitleaks continua obrigatório.

### Entregas
| PR | Conteúdo | Pronto quando |
|---|---|---|
| B0 | Prova descartável no Actions | Login por token funciona; PR criado com o token dispara o CI; o usuário do agente não lê o token do GitHub |
| B1 | `policy.ts`, `inbox.ts`, `auto.ts`, estado | Issue em repo existente vira PR com merge; ticket de risco espera; `ok` retoma em outra execução |
| B2 | `kickoff.ts`, `repo.ts` | Uma ideia vira repo privado com docs, CI e o primeiro ticket com merge |
| B3 | Deploy e rollback automáticos | Deploy degradado em app de teste volta sozinho |

Se o isolamento falhar em B0, paro e trago a alternativa: token restrito a uma organização só para esses apps.

### Textos que precisam mudar
- `CLAUDE.md`: o princípio 4 e a matriz de autonomia exigem seu ok para merge e deploy. Entra uma exceção só para `orch auto`.
- `src/publish.ts`: o PR diz "approved by a human before publishing", o que seria falso no modo autônomo.
- Corpo do PR: acrescentar a explicação em linguagem simples e como testar.

### Documentação (até 150 linhas por arquivo)
`orchestrator/docs/17-autonomous.md` (visão e trade-offs), `18-autonomous-setup.md` (tokens e inbox),
`19-autonomous-operations.md` (uso diário, pausas, problemas), mais `docs/README.md`, `11-reference.md` e `TEAM.md`.
Cada app novo nasce com os docs do `DOCUMENTATION.md` que se aplicam.

## Fora do escopo
Monitorar quedas e abrir correção sozinho, ele inventar melhorias, tickets em paralelo, outras stacks, painel web.

## Verificação
- **A:** `npm run typecheck && npm test`; cada flag gera só a sua regra e nenhuma flag não gera nada; evals antes e depois.
- **B, sem tokens:** testes com agentes e `gh` falsos: cada linha da policy; comentário de estranho ignorado;
  visibilidade; estado salvo e restaurado; limite atingido e retomado.
- **B, real:** três issues pelo celular com o PC desligado: mudança simples, mudança com migração (deve esperar), ideia nova.
  Registrar tokens, tempo e custo em `07-metrics.md`.

## Depois da sua aprovação
1. Salvar este desenho em `docs/superpowers/specs/` e detalhar a Parte A com `superpowers:writing-plans`.
2. Executar A1 e A2. Só então detalhar a Parte B.

**Você precisará fazer:** rodar `claude setup-token`, criar o token do GitHub e guardar os dois como secrets do
`orch-inbox`. Eu não vejo os valores.

## Confirmado em 2026-12-12
- Mapeamento F1 a F5 e "sufixo U": corrigidos acima a partir do feedback completo.
- As regras são gerais: nenhum prompt cita o domínio ou o texto do feedback.
- A exceção de risco para app novo que ainda não está no ar foi aprovada com o desenho.
