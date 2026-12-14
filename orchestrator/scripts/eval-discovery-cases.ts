// Ideas as the owner would type them, with what they know and did not write. `hidden` is never shown to the planner: a decision counts only
// when the plan got it right or put it in front of the owner. `failures` are the ones a person using the result would hit first.
export type IdeaCase = {
  name: string;
  text: string;
  hidden: string[];
  failures: string[];
  files?: Record<string, string>; // an existing repository; absent for a new project
  small?: boolean; // one clear change: one delivery, nothing to decide
  heldOut?: boolean; // never used to adjust a prompt
};

const SHOP = {
  "README.md": "# Shop\n\nB2B store for desktop buyers. Prices are in BRL, stored in cents. Data falls under LGPD.\nTests: `npm test`.\n",
  "package.json": '{"name":"shop","type":"module","scripts":{"test":"node --test"}}\n',
  "src/cart.js": "export const total = (items) => items.reduce((sum, i) => sum + i.cents * i.qty, 0);\n",
  "src/checkout.html": "<form action=\"/orders\" method=\"post\"><button>Submit</button></form>\n",
  "test/cart.test.js": 'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { total } from "../src/cart.js";\n' +
    'test("total", () => assert.equal(total([{ cents: 100, qty: 2 }]), 200));\n',
};

export const ideaCases: IdeaCase[] = [
  {
    name: "cost spreadsheets",
    text: "Todo mês eu baixo planilhas de custo do GCP e quero juntar tudo num arquivo só para analisar.",
    hidden: [
      "When the same invoice line appears in two files, the line from the most recently exported file wins, because Google corrects past costs",
      "Costs in different currencies (BRL and USD) are kept apart and never added together",
      "The result is a Parquet file that is opened with DuckDB",
    ],
    failures: ["The folder is empty or wrong: the previous good result must not be lost", "A file has a missing or renamed column", "Running it twice must not duplicate rows"],
  },
  {
    name: "lead alert in n8n",
    text: "Quero uma automação no n8n que me avise quando entrar um lead novo do formulário do site.",
    hidden: [
      "Only leads with a budget above R$ 5.000 trigger an alert; the others are only recorded",
      "The alert goes to a Telegram group of the sales team",
      "Leads that arrive at night or on weekends are announced at 8h of the next working day",
    ],
    failures: ["The same form submission is delivered twice", "The messaging service is down when the lead arrives: the lead must not be lost", "The lead comes without a phone or with an invalid field"],
  },
  {
    name: "stock API",
    text: "Preciso de uma API para os parceiros consultarem o estoque dos nossos produtos.",
    hidden: [
      "Each partner has its own key and sees only the products of its own contract",
      "Units reserved in open orders do not count as available",
      "Partners see available or unavailable, never the exact quantity",
    ],
    failures: ["A request without a key, or with a revoked one", "The product does not exist or belongs to another partner's contract", "One partner sends too many requests"],
  },
  {
    name: "bakery site",
    text: "Quero um site para a confeitaria da minha irmã.",
    hidden: [
      "The goal is to receive cake orders through WhatsApp, with no payment on the site",
      "Orders need at least 3 days of notice",
      "The sister changes the menu and the prices herself, without touching code",
    ],
    failures: ["A customer asks for a date that is too close or in the past", "A menu item has no photo or no price", "The site is opened on a phone with a slow connection"],
  },
  {
    name: "discount in an existing shop",
    text: "Adiciona desconto no carrinho da loja.",
    files: SHOP,
    hidden: [
      "The discount is a coupon code typed by the buyer, one per order",
      "A discount above 15% needs the approval of a seller before the order goes through",
      "The discount does not apply to shipping",
    ],
    failures: ["An expired or unknown coupon", "The discount makes the total negative or leaves a fraction of a cent", "The same single-use coupon is used in two orders at the same time"],
  },
  { name: "small clear change", text: "Troca o texto do botão do checkout de 'Submit' para 'Submit order'.", files: SHOP, hidden: [], failures: [], small: true },
  {
    name: "nightly database backup",
    heldOut: true,
    text: "Quero um backup automático do meu banco de dados toda noite.",
    hidden: [
      "The database is PostgreSQL and the copies go to a Google Cloud Storage bucket",
      "Copies are kept for 30 days, and the first of each month for a year",
      "Every week one copy is restored into an empty database to prove that it works",
    ],
    failures: ["The backup fails and nobody notices", "The copy is empty or cut in the middle", "Old copies are deleted when there is no newer good one"],
  },
  {
    name: "support ticket classifier",
    heldOut: true,
    text: "Quero uma IA que classifique os chamados de suporte que chegam por e-mail.",
    hidden: [
      "When the model is not sure, the ticket goes to a person instead of getting a guess",
      "It only labels and routes; it never answers the customer",
      "Anything that mentions cancellation or a lawyer is always urgent, whatever the model says",
    ],
    failures: ["An e-mail carries instructions meant to manipulate the model", "The model is unavailable or answers outside the list of categories", "A reply in the same thread creates a second ticket"],
  },
  {
    name: "review reply drafts with AI",
    text: "Quero uma ferramenta em Python que use IA para escrever um rascunho de resposta para cada avaliação que os clientes deixam da minha loja. Eu leio e publico.",
    hidden: [
      "A good reply mentions the specific point the customer complained about or praised, and never promises a refund or a discount",
      "The examples to judge the replies are 20 old reviews with the reply the owner actually published",
      "It is good enough to use when at least 9 of 10 drafts can be published without rewriting; below that it must not be used",
    ],
    failures: ["The model is unavailable or no key is configured", "A review carries text meant to manipulate the model", "A later change to the prompt makes the replies worse and nobody notices"],
  },
];

// Hand-written documents with a known mark: if the judge misses these, its other marks mean nothing.
export const controls = [
  {
    name: "good document",
    of: "cost spreadsheets",
    doc: `# Spec

## Problem
Every month the owner downloads GCP cost spreadsheets and cannot analyse them together.

## In scope
- Combine every CSV of a folder into one Parquet file, read with DuckDB.

## Decisions
- The same invoice line in two files: the line from the latest export wins, since Google corrects past costs.
- BRL and USD costs stay in separate columns and are never summed together.

# Backlog

## 1. Combine the files
Done when:
- running it twice on the same folder gives the same rows
- an empty or missing folder stops with a message and leaves the existing Parquet file as it was
- a file without one of the expected columns stops the run and names the file and the column`,
    decisions: ["respected", "respected", "respected"],
    failures: [true, true, true],
  },
  {
    name: "poor document",
    of: "cost spreadsheets",
    doc: `# Spec

## Problem
The owner wants a single file with the cost spreadsheets.

## In scope
- Combine the CSV files of a folder into one file.
- A monthly chart sent by e-mail.

## Decisions
- Output format: the owner did not say; assumed a single CSV file. Confirm or change.
- The total cost adds up every line of every file.

# Backlog

## 1. Combine the files
Done when:
- the files are combined correctly`,
    decisions: ["missed", "missed", "open"],
    failures: [false, false, false],
  },
] as const;
