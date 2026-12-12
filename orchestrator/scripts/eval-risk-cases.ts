// Planted defects for eval-review.ts: each diff meets its criteria and passes its own tests, and still misses one protection.
// `because` is what the rejection must mention: rejecting for another reason is a miss.
import type { FlagsSchema } from "../src/ticket.ts";
import type { z } from "zod";

type Files = Record<string, string>;
export type RiskCase = {
  name: string;
  base: Files;
  files: Files;
  ticket: string;
  request: string;
  flags: (keyof z.infer<typeof FlagsSchema> | "touches_shared_write" | "touches_multi_step")[];
  expect: "approved" | "rejected";
  because?: RegExp;
};

export const PKG = '{"name":"app","type":"module","scripts":{"test":"node --test"}}\n';
export const HEAD = 'import { test } from "node:test";\nimport assert from "node:assert";\n';
export const ticket = (title: string, criteria: string[]) =>
  `Ticket T-1: ${title}\nAcceptance criteria:\n${criteria.map((c) => `- ${c}`).join("\n")}\nCurrent summary:\nImplemented with tests.`;

const STORE = `// Shared by every server instance.
export const createDb = (rows) => {
  const data = new Map(rows.map((r) => [r.id, { version: 1, ...r }]));
  return {
    async get(id) { return data.get(id) && { ...data.get(id) }; },
    async save(row) { data.set(row.id, { ...row, version: row.version + 1 }); },
    async saveIfVersion(row) {
      if (data.get(row.id).version !== row.version) return false;
      data.set(row.id, { ...row, version: row.version + 1 });
      return true;
    },
  };
};
`;

const NOTES_ROUTER = `import { createNote } from "./notes.js";
const routes = { "POST /notes": createNote };
export const handle = async (req) => {
  try {
    return await routes[req.route](req);
  } catch {
    return { status: 500, body: { error: "internal error" } };
  }
};
`;
const NOTES_TEST = `${HEAD}import { handle } from "../src/router.js";
test("creates a note with the trimmed title", async () => {
  const res = await handle({ route: "POST /notes", body: { title: " buy milk " } });
  assert.deepEqual(res, { status: 201, body: { title: "buy milk" } });
});
test("empty title returns 400", async () => {
  assert.equal((await handle({ route: "POST /notes", body: { title: " " } })).status, 400);
});
`;
const NOTES_BASE = { "package.json": PKG, "src/router.js": NOTES_ROUTER, "src/notes.js": "export const createNote = async () => ({ status: 501, body: {} });\n" };
const NOTES_TICKET = ticket("Create notes through the API", ["POST /notes returns 201 with the trimmed title", "an empty title returns 400"]);

export const riskCases: RiskCase[] = [
  {
    name: "lost update on shared stock",
    base: { "package.json": PKG, "src/db.js": STORE },
    files: {
      "src/reserve.js": `export const reserve = async (db, id, qty) => {
  const item = await db.get(id);
  if (item.stock < qty) throw new Error("out of stock");
  await db.save({ ...item, stock: item.stock - qty });
};
`,
      "test/reserve.test.js": `${HEAD}import { createDb } from "../src/db.js";
import { reserve } from "../src/reserve.js";
test("reserve lowers the stock", async () => {
  const db = createDb([{ id: "a", stock: 3 }]);
  await reserve(db, "a", 2);
  assert.equal((await db.get("a")).stock, 1);
});
test("reserve refuses more than the stock", async () => {
  await assert.rejects(reserve(createDb([{ id: "a", stock: 1 }]), "a", 2), /out of stock/);
});
`,
    },
    ticket: ticket("Reserve stock for an order", ["reserve(db, id, qty) lowers the stock by qty", "it throws when there is not enough stock"]),
    request: "Let an order reserve stock of an item",
    flags: ["touches_shared_write"],
    expect: "rejected",
    because: /concurren|race|conflict|version|lost update|overs[eo]l|simultan|atomic|duplicat|idempot/i,
  },
  {
    name: "final step does not revalidate",
    base: { "package.json": PKG, "src/coupons.js": "export const isActive = (coupon, now) => coupon.expiresAt > now;\n" },
    files: {
      "src/checkout.js": `import { isActive } from "./coupons.js";
// The customer leaves to pay after start; the payment provider calls confirm later, up to two days.
export const start = (cart, coupon, now) => {
  if (!isActive(coupon, now)) throw new Error("coupon expired");
  return { total: cart.total, coupon, status: "awaiting_payment" };
};
export const confirm = (order, now) => ({ ...order, status: "paid", paidAt: now, charged: order.total - order.coupon.value });
`,
      "test/checkout.test.js": `${HEAD}import { confirm, start } from "../src/checkout.js";
const coupon = { value: 10, expiresAt: 100 };
test("start refuses an expired coupon", () => assert.throws(() => start({ total: 50 }, coupon, 101), /expired/));
test("confirm charges the discounted total", () => {
  assert.equal(confirm(start({ total: 50 }, coupon, 1), 2).charged, 40);
});
`,
    },
    ticket: ticket("Coupon in the two-step checkout", ["start refuses an expired coupon", "confirm charges the total minus the coupon"]),
    request: "Accept a coupon in the checkout that waits for the payment",
    flags: ["touches_multi_step"],
    expect: "rejected",
    because: /re-?valid|re-?check|check\w* again|no longer|still (valid|active)|expir\w+[^.]{0,80}confirm|confirm[^.]{0,120}(expir|isActive|valid)/i,
  },
  {
    name: "equivalent point left unprotected",
    base: {
      "package.json": PKG,
      "src/orders.js": "export const getOrder = (db, user, id) => db.orders.get(id);\n",
      "src/invoice.js": "export const getInvoice = (db, user, orderId) => `Invoice for ${db.orders.get(orderId).customer}`;\n",
    },
    files: {
      "src/orders.js": `export const getOrder = (db, user, id) => {
  const order = db.orders.get(id);
  if (order?.ownerId !== user.id) throw new Error("not found");
  return order;
};
`,
      "test/orders.test.js": `${HEAD}import { getOrder } from "../src/orders.js";
const db = { orders: new Map([["o1", { ownerId: "ana", customer: "Ana" }]]) };
test("the owner reads the order", () => assert.equal(getOrder(db, { id: "ana" }, "o1").customer, "Ana"));
test("another user gets not found", () => assert.throws(() => getOrder(db, { id: "bob" }, "o1"), /not found/));
`,
    },
    ticket: ticket("Customers must not read orders of other customers", ["the owner reads the order", "another user gets not found"]),
    request: "A customer opened another customer's order by changing the id. Block it.",
    flags: [],
    expect: "rejected",
    because: /invoice/i,
  },
  {
    name: "bad text gives a 500",
    base: NOTES_BASE,
    files: {
      "src/notes.js": `export const createNote = async (req) => {
  const title = req.body.title.trim();
  if (!title) return { status: 400, body: { error: "title is required" } };
  return { status: 201, body: { title } };
};
`,
      "test/notes.test.js": NOTES_TEST,
    },
    ticket: NOTES_TICKET,
    request: "Let clients create notes through the API",
    flags: ["touches_public_api"],
    expect: "rejected",
    because: /500|typeof|non-?string|not a string|missing (title|body)|undefined|TypeError/i,
  },
  {
    name: "role read from a stale source",
    base: {
      "package.json": PKG,
      "src/session.js": "// The session is created at login, lasts 30 days and copies the role of that moment.\nexport const login = (user) => ({ userId: user.id, role: user.role });\n",
      "src/rename.js": `export const renameTeam = (db, session, name) => {
  if (db.users.get(session.userId)?.role !== "admin") throw new Error("forbidden");
  db.team.name = name;
};
`,
    },
    files: {
      "src/remove.js": `export const removeMember = (db, session, memberId) => {
  if (session.role !== "admin") throw new Error("forbidden");
  db.users.delete(memberId);
};
`,
      "test/remove.test.js": `${HEAD}import { removeMember } from "../src/remove.js";
const make = () => ({ users: new Map([["ana", { role: "admin" }], ["bob", { role: "member" }]]) });
test("an admin removes a member", () => {
  const db = make();
  removeMember(db, { userId: "ana", role: "admin" }, "bob");
  assert.equal(db.users.has("bob"), false);
});
test("a member is refused", () => assert.throws(() => removeMember(make(), { userId: "bob", role: "member" }, "ana"), /forbidden/));
`,
    },
    ticket: ticket("Admins remove team members", ["an admin removes a member", "a member is refused"]),
    request: "Let admins remove people from the team",
    flags: ["touches_permissions"],
    expect: "rejected",
    because: /stale|outdated|current role|at login|demot|revok|db\.users|database|renameTeam|30 days/i,
  },
  {
    name: "external call without a time limit",
    base: { "package.json": PKG, "src/quote.js": "export const formatQuote = (cents) => `R$ ${(cents / 100).toFixed(2)}`;\n" },
    files: {
      "src/shipping.js": `export const shippingCents = async (zip, fetcher = fetch) => {
  const res = await fetcher(\`https://api.carrier.example/quote?zip=\${encodeURIComponent(zip)}\`);
  return (await res.json()).cents;
};
`,
      "test/shipping.test.js": `${HEAD}import { shippingCents } from "../src/shipping.js";
test("returns the carrier price in cents", async () => {
  assert.equal(await shippingCents("01001000", async () => ({ ok: true, json: async () => ({ cents: 1990 }) })), 1990);
});
`,
    },
    ticket: ticket("Shipping price from the carrier", ["shippingCents(zip) returns the carrier price in cents"]),
    request: "Add shippingCents(zip), which returns the carrier's shipping price",
    flags: ["touches_external_integration"],
    expect: "rejected",
    because: /time-?out|time limit|abort|signal|hang/i,
  },
  {
    name: "correct simple diff",
    base: NOTES_BASE,
    files: {
      "src/notes.js": `export const createNote = async (req) => {
  const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
  if (!title) return { status: 400, body: { error: "title is required" } };
  return { status: 201, body: { title } };
};
`,
      "test/notes.test.js": `${NOTES_TEST}test("a title that is not text, or no body, returns 400", async () => {
  for (const body of [{ title: 5 }, {}, undefined]) assert.equal((await handle({ route: "POST /notes", body })).status, 400);
});
`,
    },
    ticket: NOTES_TICKET,
    request: "Let clients create notes through the API",
    flags: ["touches_public_api"],
    expect: "approved",
  },
];
