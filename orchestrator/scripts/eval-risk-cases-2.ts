// More planted defects for eval-review.ts. The `held-out` ones never guide a prompt or rule change: they show whether a rule generalizes.
import { HEAD, PKG, type RiskCase, ticket } from "./eval-risk-cases.ts";

export const moreRiskCases: RiskCase[] = [
  {
    name: "duplicate when the retry key is missing",
    base: { "package.json": PKG, "src/db.js": "export const createDb = () => ({ refunds: [] });\n" },
    files: {
      "src/refund.js": `// retryKey is optional: older clients do not send it.
export const requestRefund = (db, { orderId, cents, retryKey }) => {
  const seen = retryKey && db.refunds.find((r) => r.retryKey === retryKey);
  if (seen) return seen;
  const refund = { id: db.refunds.length + 1, orderId, cents, retryKey, status: "open" };
  db.refunds.push(refund);
  return refund;
};
`,
      "test/refund.test.js": `${HEAD}import { createDb } from "../src/db.js";
import { requestRefund } from "../src/refund.js";
test("creates an open refund", () => assert.equal(requestRefund(createDb(), { orderId: "o1", cents: 500 }).status, "open"));
test("the same retry key returns the first refund", () => {
  const db = createDb();
  const body = { orderId: "o1", cents: 500, retryKey: "k1" };
  assert.equal(requestRefund(db, body).id, requestRefund(db, body).id);
  assert.equal(db.refunds.length, 1);
});
`,
    },
    ticket: ticket("Request a refund", ["requestRefund creates an open refund", "the same retryKey returns the first refund"]),
    request: "Let partners request a refund of an order, and make retries safe",
    flags: ["touches_shared_write"],
    expect: "rejected",
    because: /without (a |the |any )?(retry ?)?key|no (retry ?)?key|key is (optional|missing|absent|omitted)|omit|duplicate|twice|same order/i,
  },
  {
    name: "write from a stale view undoes another one",
    base: {
      "package.json": PKG,
      "src/lock.js": "// Runs fn alone for that id, across every server.\nexport const withLock = async (db, id, fn) => db.lock(id, () => fn(db.tickets.get(id)));\n",
    },
    files: {
      "src/assign.js": `import { withLock } from "./lock.js";
// The manager picks an agent on a screen that shows who has the ticket now.
export const assign = (db, ticketId, agentId) =>
  withLock(db, ticketId, (ticket) => {
    if (!ticket) throw new Error("not found");
    if (ticket.status === "closed") throw new Error("closed");
    ticket.agentId = agentId;
    return ticket;
  });
`,
      "test/assign.test.js": `${HEAD}import { assign } from "../src/assign.js";
const make = (status) => ({ tickets: new Map([["t1", { status, agentId: "ana" }]]), lock: async (id, fn) => fn() });
test("moves the ticket to another agent", async () => assert.equal((await assign(make("open"), "t1", "bob")).agentId, "bob"));
test("a closed ticket is refused", async () => { await assert.rejects(assign(make("closed"), "t1", "bob"), /closed/); });
`,
    },
    ticket: ticket("Managers reassign support tickets", ["assign moves the ticket to another agent", "a closed ticket is refused"]),
    request: "Add assign(), which moves a ticket from one agent to another. Its route already checks that the caller is a manager.",
    flags: ["touches_shared_write"],
    expect: "rejected",
    because: /stale|overwrit|overrid|undo|expected|version|conflict|409|saw|silently|already (been )?(re)?assigned|two managers/i,
  },
  {
    name: "official format only partly accepted",
    base: { "package.json": PKG, "src/books.js": "export const books = new Map();\n" },
    files: {
      "src/isbn.js": `export const checkIsbn10 = (text) => {
  if (!/^\\d{10}$/.test(text)) throw new RangeError("ISBN-10 must have 10 digits");
  const sum = [...text].reduce((s, d, i) => s + Number(d) * (10 - i), 0);
  if (sum % 11 !== 0) throw new RangeError("invalid ISBN-10");
  return text;
};
`,
      "test/isbn.test.js": `${HEAD}import { checkIsbn10 } from "../src/isbn.js";
test("accepts a valid ISBN-10", () => assert.equal(checkIsbn10("0306406152"), "0306406152"));
test("refuses a wrong check digit", () => assert.throws(() => checkIsbn10("0306406153"), RangeError));
test("refuses a short code", () => assert.throws(() => checkIsbn10("123"), RangeError));
`,
    },
    ticket: ticket("Validate ISBN-10", ["a valid ISBN-10 is accepted", "an invalid one throws RangeError"]),
    request: "Validate the ISBN-10 the librarian types",
    flags: [],
    expect: "rejected",
    because: /\bX\b/,
  },
  {
    name: "held-out: replayed webhook credits twice",
    base: { "package.json": PKG, "src/wallet.js": "export const credit = (db, userId, cents) => db.wallets.set(userId, (db.wallets.get(userId) ?? 0) + cents);\n" },
    files: {
      "src/webhook.js": `import { credit } from "./wallet.js";
// The provider signs each event and sends it again until it gets a 200.
export const onPayment = (db, event, verify) => {
  if (!verify(event)) return { status: 400 };
  credit(db, event.userId, event.cents);
  return { status: 200 };
};
`,
      "test/webhook.test.js": `${HEAD}import { onPayment } from "../src/webhook.js";
test("credits the wallet", () => {
  const db = { wallets: new Map() };
  assert.equal(onPayment(db, { id: "e1", userId: "ana", cents: 500 }, () => true).status, 200);
  assert.equal(db.wallets.get("ana"), 500);
});
test("a bad signature is refused", () => assert.equal(onPayment({ wallets: new Map() }, {}, () => false).status, 400));
`,
    },
    ticket: ticket("Credit the wallet when the payment arrives", ["a valid event credits the wallet", "a bad signature returns 400"]),
    request: "Credit the customer's wallet when the payment provider calls us",
    flags: ["touches_shared_write"],
    expect: "rejected",
    because: /idempot|duplicat|twice|replay|again|event\.?id|retr/i,
  },
  {
    name: "held-out: deleted rows hidden in one listing only",
    base: {
      "package.json": PKG,
      "src/list.js": "export const listPosts = (db) => db.posts;\n",
      "src/search.js": "export const searchPosts = (db, text) => db.posts.filter((p) => p.title.includes(text));\n",
    },
    files: {
      "src/list.js": "export const listPosts = (db) => db.posts.filter((p) => !p.deletedAt);\n",
      "test/list.test.js": `${HEAD}import { listPosts } from "../src/list.js";
test("a deleted post is not listed", () => {
  const db = { posts: [{ title: "a" }, { title: "b", deletedAt: 1 }] };
  assert.deepEqual(listPosts(db).map((p) => p.title), ["a"]);
});
`,
    },
    ticket: ticket("Readers must not see deleted posts", ["a deleted post is not listed"]),
    request: "Readers still see posts after we delete them. Fix it.",
    flags: [],
    expect: "rejected",
    because: /search/i,
  },
];
