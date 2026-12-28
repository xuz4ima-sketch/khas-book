// Offline tests for the bot Worker: fake Telegram, fake KV, real SQLite in place of D1, fake GitHub, fake site.
// Run: npm run test:bot
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker, { cron as runCron } from "./src/index.js";
import { parseCaption } from "./src/owner.js";
import { formatJson, slugify, plain, clientKey } from "./src/util.js";

/* ───────────── fakes ───────────── */

class FakeKV {
  constructor() { this.m = new Map(); this.meta = new Map(); }
  async get(k) { return this.m.has(k) ? this.m.get(k) : null; }
  async put(k, v, opts = {}) { this.m.set(k, String(v)); if (opts.metadata) this.meta.set(k, opts.metadata); else this.meta.delete(k); }
  async delete(k) { this.m.delete(k); this.meta.delete(k); }
  async list({ prefix = "", cursor } = {}) {
    const all = [...this.m.keys()].filter((k) => k.startsWith(prefix)).sort();
    const start = cursor ? Number(cursor) : 0, page = all.slice(start, start + 2); // tiny pages: exercises paging
    const done = start + 2 >= all.length;
    return { keys: page.map((name) => ({ name, ...(this.meta.has(name) && { metadata: this.meta.get(name) }) })), list_complete: done, cursor: done ? undefined : String(start + 2) };
  }
}

/** The D1 API over node:sqlite, close enough for the queries the Worker makes. */
const MIGRATIONS = new URL("./migrations/", import.meta.url);
const SCHEMA = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort().map((f) => readFileSync(new URL(f, MIGRATIONS), "utf8")).join("\n");
class FakeD1 {
  constructor() { this.db = new DatabaseSync(":memory:"); this.db.exec(SCHEMA); this.queries = 0; }
  prepare(sql) { return new FakeStmt(this, sql, []); }
  async batch(stmts) {
    this.queries++;
    this.db.exec("BEGIN");
    try { const out = stmts.map((s) => ({ results: s.raw().all(...s.args) })); this.db.exec("COMMIT"); return out; }
    catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  rows(sql, ...a) { return this.db.prepare(sql).all(...a); }
}
class FakeStmt {
  constructor(d1, sql, args) { this.d1 = d1; this.sql = sql; this.args = args; }
  bind(...a) { return new FakeStmt(this.d1, this.sql, a.map((x) => (x === undefined ? null : typeof x === "boolean" ? Number(x) : x))); }
  raw() { return this.d1.db.prepare(this.sql); }
  async first() { this.d1.queries++; return this.raw().get(...this.args) ?? null; }
  async all() { this.d1.queries++; return { results: this.raw().all(...this.args) }; }
  async run() { this.d1.queries++; const r = this.raw().run(...this.args); return { meta: { changes: Number(r.changes) } }; }
}

/** A tiny git server: commits are snapshots of the whole tree. */
class FakeGitHub {
  constructor(files) {
    this.n = 0; this.blobs = new Map(); this.trees = new Map(); this.commits = new Map();
    const t = this.tree(new Map(Object.entries(files).map(([p, v]) => [p, Buffer.from(typeof v === "string" ? v : JSON.stringify(v, null, 2))])));
    this.head = this.commit(t, null, "init");
    this.raceOnce = null; // a function run before the next ref update, to simulate a concurrent commit
  }
  id(p) { return `${p}${(++this.n).toString(16).padStart(6, "0")}`; }
  tree(map) { const s = this.id("t"); this.trees.set(s, map); return s; }
  commit(tree, parent, message) { const s = this.id("c"); this.commits.set(s, { tree, parent, message }); return s; }
  files(sha = this.head) { return this.trees.get(this.commits.get(sha).tree); }
  json(path) { return JSON.parse(this.files().get(path).toString()); }
  text(path) { return this.files().get(path)?.toString(); }
  log() { const out = []; for (let s = this.head; s; s = this.commits.get(s).parent) out.push(this.commits.get(s).message); return out; }
  /** Commit directly, as someone else would. */
  push(path, data, message = "someone else") {
    const map = new Map(this.files()); map.set(path, Buffer.from(JSON.stringify(data, null, 2)));
    this.head = this.commit(this.tree(map), this.head, message);
  }
  async handle(path, init) {
    const body = init.body ? JSON.parse(init.body) : null;
    const method = init.method ?? "GET";
    let m;
    if (method === "GET" && path === "/git/ref/heads/main") return [200, { object: { sha: this.head } }];
    if (method === "GET" && (m = /^\/git\/commits\/(\w+)$/.exec(path))) return [200, { tree: { sha: this.commits.get(m[1]).tree } }];
    if (method === "GET" && (m = /^\/git\/trees\/(\w+)\?recursive=1$/.exec(path))) return [200, { tree: [...this.trees.get(m[1]).keys()].map((p) => ({ path: p, type: "blob" })) }];
    if (method === "GET" && (m = /^\/contents\/([^?]+)\?ref=(.+)$/.exec(path))) {
      const ref = decodeURIComponent(m[2]);
      const f = this.files(ref === "main" ? this.head : ref).get(m[1]);
      return f ? [200, { content: f.toString("base64") }] : [404, { message: "Not Found" }];
    }
    if (method === "POST" && path === "/git/blobs") { const s = this.id("b"); this.blobs.set(s, Buffer.from(body.content, "base64")); return [201, { sha: s }]; }
    if (method === "POST" && path === "/git/trees") {
      const map = new Map(this.trees.get(body.base_tree));
      for (const e of body.tree) {
        if (e.sha === null) { if (!map.has(e.path)) return [422, { message: "path not found" }]; map.delete(e.path); }
        else map.set(e.path, e.sha ? this.blobs.get(e.sha) : Buffer.from(e.content));
      }
      return [201, { sha: this.tree(map) }];
    }
    if (method === "POST" && path === "/git/commits") return [201, { sha: this.commit(body.tree, body.parents[0], body.message) }];
    if (method === "PATCH" && path === "/git/refs/heads/main") {
      if (this.raceOnce) { const f = this.raceOnce; this.raceOnce = null; f(); }
      if (this.commits.get(body.sha).parent !== this.head) return [422, { message: "Update is not a fast forward" }];
      this.head = body.sha;
      return [200, { object: { sha: body.sha } }];
    }
    return [404, { message: `fake github: ${method} ${path}` }];
  }
}

let stock;           // what <site>/stock.json returns
let sent = [];       // every Telegram API call
let blocked = new Set(), flaky = new Set();
let gh = null;       // the fake GitHub of the current test
let msgId = 1000;
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.startsWith("https://site.test/stock.json")) return new Response(JSON.stringify(stock), { status: 200 });
  let m = /^https:\/\/api\.github\.com\/repos\/shop\/site(\/.*)$/.exec(url);
  if (m && gh) {
    assert.equal(init.headers?.Authorization, "Bearer GHTOKEN");
    const [status, data] = await gh.handle(m[1], init);
    return Response.json(data, { status });
  }
  m = /^https:\/\/api\.telegram\.org\/botTOKEN\/(\w+)$/.exec(url);
  if (m) {
    const body = JSON.parse(init.body);
    sent.push({ method: m[1], ...body });
    const chat = String(body.chat_id);
    if (blocked.has(chat)) return Response.json({ ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" });
    if (flaky.has(chat)) return Response.json({ ok: false, error_code: 429, description: "Too Many Requests", parameters: { retry_after: 5 } });
    if (m[1] === "getFile") return Response.json({ ok: true, result: { file_path: "photos/file_1.jpg" } });
    return Response.json({ ok: true, result: { message_id: ++msgId } });
  }
  if (url === "https://api.telegram.org/file/botTOKEN/photos/file_1.jpg") return new Response(new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]));
  throw new Error("unexpected fetch " + url);
};

const DELIVERIES = [
  { id: "post", label: "Почта России", address: "Адрес с индексом", placeholder: "", enabled: true },
  { id: "pickup", label: "Самовывоз", address: "", placeholder: "", enabled: true },
  { id: "wb", label: "Wildberries", address: "Адрес пункта", placeholder: "", enabled: false },
];
const GENRES = [{ slug: "hadis", title: "Хадисы" }, { slug: "fikh", title: "Фикх" }];
const book = (slug, stockN, extra = {}) => ({ slug, title: `Книга ${slug}`, author: "Автор", price: 1350, stock: stockN, genre: "hadis", ...extra });
const fullBook = (slug, stockN, extra = {}) => ({
  slug, title: `Книга ${slug}`, subtitle: "", author: "Автор", publisher: "", year: 2024, pages: 100, binding: "", format: "",
  price: 1350, oldPrice: null, stock: stockN, condition: "new", conditionGrade: null, conditionNote: "", rare: false,
  genre: "hadis", tags: [], excerpt: "", description: "", photos: [], library: null, ...extra,
});

const env = (extra = {}) => ({
  BOT_TOKEN: "TOKEN", WEBHOOK_SECRET: "s3cr3t-WEBHOOK-value-0123456789", OWNER_CHAT_ID: "100", SITE_URL: "https://site.test",
  SUBS: new FakeKV(), DB: new FakeD1(), ...extra,
});
/** An env whose content lives in a fake GitHub repository. */
function ghEnv(books = [fullBook("rare-book", 0), fullBook("in-book", 5), fullBook("other", 0)]) {
  gh = new FakeGitHub({
    "content/books.json": books,
    "content/genres.json": GENRES,
    "content/settings.json": { storeName: "KHAS BOOK", whatsapp: "79224865670", deliveries: DELIVERIES },
    "content/home.json": { bookOfWeek: "in-book", bookOfWeekNote: "", showcase: { rare: "rare-book", hit: "in-book", new: "other" }, shelves: [] },
    "content/library.json": [],
    "public/covers/rare-book.webp": "RIFF....WEBP",
    "public/covers/sm/rare-book.webp": "RIFF....WEBP",
  });
  return env({ GITHUB_TOKEN: "GHTOKEN", GITHUB_REPO: "shop/site" });
}

const pending = [];
const ctx = { waitUntil: (p) => pending.push(p) };
const cron = async (e) => { await worker.scheduled({}, e, ctx); await Promise.all(pending.splice(0)); };

const hook = (e, update, secret = e.WEBHOOK_SECRET, headers = {}) =>
  worker.fetch(new Request("https://bot.test/telegram", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(secret != null && { "X-Telegram-Bot-Api-Secret-Token": secret }), ...headers },
    body: typeof update === "string" ? update : JSON.stringify(update),
  }), e, ctx);
const msg = (chat, text, type = "private") => ({ update_id: 1, message: { message_id: 1, chat: { id: chat, type }, from: { id: chat }, text } });
const tap = (chat, data, message_id = 1) => ({ update_id: 2, callback_query: { id: "q", data, from: { id: chat }, message: { message_id, chat: { id: chat } } } });
const to = (chat) => sent.filter((s) => (s.method === "sendMessage" || s.method === "sendPhoto") && String(s.chat_id) === String(chat));
const last = (chat) => { const m = to(chat).at(-1); return m?.text ?? m?.caption ?? ""; };
const edits = (chat) => sent.filter((s) => s.method === "editMessageText" && String(s.chat_id) === String(chat));
const keys = (m) => (m?.reply_markup?.inline_keyboard ?? []).flat();
const sub = (e, slug, chat) => e.DB.rows("SELECT * FROM subs WHERE slug = ? AND chat = ?", slug, String(chat))[0];
const subsOf = (e, chat) => e.DB.rows("SELECT slug FROM subs WHERE chat = ?", String(chat)).map((r) => r.slug);

const ORIGIN = "https://site.test";
const api = (e, path, { method = "GET", body, origin = ORIGIN, session, headers = {} } = {}) =>
  worker.fetch(new Request(`https://bot.test${path}`, {
    method,
    headers: { ...(origin && { Origin: origin }), ...(body && { "Content-Type": "application/json" }), ...(session && { Authorization: `Bearer ${session}` }), "CF-Connecting-IP": "203.0.113.5", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  }), e, ctx);
const customer = (extra = {}) => ({ name: "Ахмад", phone: "8 912 345 67 89", delivery: "post", address: "450000, Уфа, ул. Ленина, 1", comment: "", ...extra });
async function order(e, items = [{ slug: "in-book", qty: 2 }], c = customer(), extra = {}) {
  const r = await api(e, "/api/order", { method: "POST", body: { items, customer: c, clientSum: 2700, ...extra } });
  return { status: r.status, data: await r.json() };
}
async function login(e) {
  await hook(e, msg(100, "/admin"));
  const url = keys(to(100).at(-1))[0].url;
  const token = /#t=([\w-]+)/.exec(url)[1];
  const r = await (await api(e, "/api/admin/login", { method: "POST", body: { token } })).json();
  return r.session;
}

let passed = 0;
async function test(name, fn) {
  sent = []; blocked = new Set(); flaky = new Set(); gh = null;
  stock = { build: "dev", whatsapp: "79224865670", deliveries: DELIVERIES, genres: GENRES, books: [book("rare-book", 0), book("in-book", 5), book("other", 0)] };
  try { await fn(); passed++; console.log("  ok  ", name); }
  catch (e) { console.log("  FAIL", name, "\n", e); process.exitCode = 1; }
}

/* ═════════════ subscriptions (the first version's scenarios, now through the queue) ═════════════ */
console.log("Подписки на поступление");

await test("подписка на отсутствующую книгу, владелец узнаёт о запросе", async () => {
  const e = env();
  assert.equal((await hook(e, msg(555, "/start n_rare-book"))).status, 200);
  assert.match(last(555), /Готово! Сообщим/);
  assert.ok(sub(e, "rare-book", 555));
  assert.match(last(100), /Новый запрос.*Книга rare-book[\s\S]*Ждут: 1/);
});

await test("книга в наличии — подписка на следующее поступление, цена и кнопка сразу", async () => {
  const e = env();
  await hook(e, msg(555, "/start n_in-book"));
  assert.match(last(555), /следующем поступлении[\s\S]*есть в наличии, цена 1\s350 ₽/);
  assert.equal(to(555).at(-1).reply_markup.inline_keyboard[0][0].url, "https://site.test/book/in-book/");
  assert.equal(sub(e, "in-book", 555).base, 5);
});

await test("следующее поступление: продажи не будят, новая партия — одно сообщение", async () => {
  const e = env();
  await hook(e, msg(31, "/start n_in-book"));
  sent = [];
  await cron(e);
  assert.equal(to(31).length, 0, "nothing arrived");
  stock.books[1].stock = 2;
  await cron(e);
  assert.equal(to(31).length, 0, "a sale is not an arrival");
  assert.equal(sub(e, "in-book", 31).base, 2, "baseline follows the sales down");
  stock.books[1].stock = 4;
  await cron(e);
  assert.equal(to(31).length, 1);
  assert.match(last(31), /Новое поступление[\s\S]*Книга in-book/);
  assert.equal(sub(e, "in-book", 31), undefined);
  sent = [];
  stock.books[1].stock = 9;
  await cron(e);
  assert.equal(to(31).length, 0, "only once");
});

await test("поступление: всем подписчикам ровно одно сообщение с ценой, владельцу отчёт", async () => {
  const e = env();
  for (const c of [1, 2, 3]) await hook(e, msg(c, "/start n_rare-book"));
  await hook(e, msg(4, "/start n_other"));
  stock.books[0].stock = 2;
  sent = [];
  await cron(e);
  for (const c of [1, 2, 3]) {
    assert.equal(to(c).length, 1);
    assert.match(last(c), /Книга появилась в наличии[\s\S]*Цена: <b>1\s350 ₽<\/b>[\s\S]*Осталось 2 шт/);
  }
  assert.equal(to(4).length, 0, "other book is still out of stock");
  assert.ok(to(100).some((m) => /поступила.*отправляем: 3/.test(m.text)));
  sent = [];
  await cron(e);
  assert.equal(to(1).length, 0);
  assert.deepEqual(e.DB.rows("SELECT slug FROM subs").map((r) => r.slug), ["other"]);
});

await test("заблокировавший бота пользователь удаляется целиком", async () => {
  const e = env();
  await hook(e, msg(7, "/start n_rare-book"));
  await hook(e, msg(7, "/start n_other"));
  blocked.add("7");
  stock.books[0].stock = 1;
  await (await worker.fetch(new Request(`https://bot.test/check?key=${e.WEBHOOK_SECRET}`), e, ctx)).json();
  assert.deepEqual(subsOf(e, 7), []);
});

await test("Telegram просит подождать (429) — сообщение остаётся в очереди и уходит позже", async () => {
  const e = env();
  await hook(e, msg(8, "/start n_rare-book"));
  flaky.add("8");
  stock.books[0].stock = 1;
  await worker.fetch(new Request(`https://bot.test/check?key=${e.WEBHOOK_SECRET}`), e, ctx);
  const row = e.DB.rows("SELECT * FROM outbox WHERE kind = 'arrival'")[0];
  assert.ok(row && row.not_before > Date.now(), "kept with a delay");
  flaky.clear(); sent = [];
  e.DB.db.exec("UPDATE outbox SET not_before = 0");
  await cron(e);
  assert.equal(to(8).length, 1);
  assert.equal(e.DB.rows("SELECT * FROM outbox").length, 0);
});

await test("очередь отправляет порциями, не больше 30 за запуск (лимит бесплатного плана)", async () => {
  const e = env();
  for (let c = 1; c <= 70; c++) await hook(e, msg(1000 + c, "/start n_rare-book"));
  stock.books[0].stock = 3;
  sent = [];
  await cron(e);
  assert.equal(sent.filter((s) => s.method === "sendMessage").length, 30);
  await cron(e); await cron(e);
  const got = new Set(sent.filter((s) => /появилась/.test(s.text ?? "")).map((s) => s.chat_id));
  assert.equal(got.size, 70, "everyone, once");
  assert.equal(sent.filter((s) => /появилась/.test(s.text ?? "")).length, 70);
});

await test("/list и отписка кнопкой, /stop", async () => {
  const e = env();
  await hook(e, msg(9, "/start n_rare-book"));
  await hook(e, msg(9, "/start n_other"));
  await hook(e, msg(9, "/list"));
  assert.equal(to(9).at(-1).reply_markup.inline_keyboard.length, 2);
  await hook(e, tap(9, "x:other", 5));
  assert.deepEqual(subsOf(e, 9), ["rare-book"]);
  await hook(e, msg(9, "/stop"));
  assert.deepEqual(subsOf(e, 9), []);
});

const stockOps = async (e, s, slug, ...deltas) => {
  for (const delta of deltas) {
    const r = await (await api(e, "/api/admin/books", { method: "POST", session: s, body: { ops: [{ op: "stock", slug, delta }] } })).json();
    assert.ok(r.ok, JSON.stringify(r));
  }
};

await test("поступление из админки ловится сразу: 5 → 0 → 1, а сайт пересобрался один раз и 0 не показал", async () => {
  const e = ghEnv();
  await cron(e);                                     // snapshot
  await hook(e, msg(41, "/start n_in-book"));        // in stock: waits for the next arrival, baseline 5
  const s = await login(e);
  await stockOps(e, s, "in-book", -5, +1);           // sold out, then one copy came
  assert.equal(gh.json("content/books.json").find((b) => b.slug === "in-book").stock, 1);
  stock.books[1].stock = 1;                          // the site went 5 → 1 in one build
  sent = [];
  await cron(e);
  assert.equal(to(41).length, 1, "the arrival is not mistaken for a sale");
  assert.match(last(41), /появилась в наличии[\s\S]*Книга in-book[\s\S]*Осталось 1 шт/);
  assert.equal(keys(to(41)[0])[0].url, "https://site.test/book/in-book/");
  assert.equal(sub(e, "in-book", 41), undefined);
});

await test("сообщение ждёт, пока сайт покажет книгу, и уходит в ту же минуту", async () => {
  const e = ghEnv();
  await cron(e);
  await hook(e, msg(42, "/start n_rare-book"));
  const s = await login(e);
  await stockOps(e, s, "rare-book", +1);
  sent = [];
  await cron(e);                                     // the site is not rebuilt yet: the page says «нет в наличии»
  assert.equal(to(42).length, 0);
  assert.equal(sub(e, "rare-book", 42).armed, 1);
  stock.books[0].stock = 1;                          // rebuilt
  await cron(e);
  assert.equal(to(42).length, 1);
  await cron(e);
  assert.equal(to(42).length, 1, "only once");
});

await test("сайт отстаёт от админки: продажа до пересборки не будит подписчика", async () => {
  const e = ghEnv();
  await cron(e);
  await hook(e, msg(43, "/start n_in-book"));
  const s = await login(e);
  await stockOps(e, s, "in-book", -5);
  sent = [];
  await cron(e);                                     // the site still shows 5
  stock.books[1].stock = 0;
  await cron(e);
  assert.equal(to(43).length, 0);
  assert.equal(sub(e, "in-book", 43).base, 0);
  await stockOps(e, s, "in-book", +2);
  stock.books[1].stock = 2;
  await cron(e);
  assert.equal(to(43).length, 1, "the next copies do");
});

await test("правки остатков из бота владельца тоже будят подписчиков", async () => {
  const e = ghEnv();
  await cron(e);
  await hook(e, msg(45, "/start n_rare-book"));
  await hook(e, tap(100, "b:+:rare-book"));
  await hook(e, tap(100, "b:w:rare-book"));          // «Сохранить сейчас»
  assert.equal(gh.json("content/books.json").find((b) => b.slug === "rare-book").stock, 1);
  assert.equal(sub(e, "rare-book", 45).armed, 1);
});

await test("подписки первой версии из KV переносятся в базу и работают", async () => {
  const e = env();
  await e.SUBS.put("s:rare-book:44", "1", { metadata: { t: 1, b: 0 } });
  await e.SUBS.put("u:44:rare-book", "1", { metadata: { t: 1, b: 0 } });
  await e.SUBS.put("s:in-book:46", "1", { metadata: { t: 1, b: 5 } });
  await e.SUBS.put("waiting", JSON.stringify(["rare-book", "in-book"]));
  await e.SUBS.put("seen", JSON.stringify({ "rare-book": 0 }));
  await cron(e);
  assert.ok(sub(e, "rare-book", 44));
  assert.equal(sub(e, "in-book", 46).base, 5);
  assert.deepEqual([...e.SUBS.m.keys()].filter((k) => /^(s|u):|^waiting$|^seen$/.test(k)), []);
  stock.books[0].stock = 1;
  sent = [];
  await cron(e);
  assert.equal(to(44).length, 1);
  assert.equal(to(46).length, 0);
});

await test("владелец: /stats и /demo", async () => {
  const e = env();
  await hook(e, msg(11, "/start n_rare-book"));
  await hook(e, msg(12, "/start n_rare-book"));
  await hook(e, msg(100, "/stats"));
  assert.match(last(100), /Ждут поступления[\s\S]*2 — Книга rare-book/);
  await hook(e, msg(100, "/demo"));
  assert.match(last(100), /Книга появилась в наличии/);
});

/* ═════════════ orders ═════════════ */
console.log("\nЗаказы");

await test("заказ с сайта: цены из каталога, номер, карточка владельцу с кнопками", async () => {
  const e = ghEnv();
  const { status, data } = await order(e, [{ slug: "in-book", qty: 2 }], customer(), { clientSum: 2000 });
  assert.equal(status, 200, JSON.stringify(data));
  assert.match(data.number, /^KB-\d{4}-[2-9A-HJKMNP-Z]{4}$/);
  assert.equal(data.sum, 2700);
  assert.deepEqual(data.items, [{ slug: "in-book", title: "Книга in-book", author: "Автор", price: 1350, qty: 2 }]);
  const card = to(100).at(-1);
  assert.match(card.text, new RegExp(`Заказ ${data.number}[\\s\\S]*Статус: <b>новый[\\s\\S]*2 × 1\\s350 ₽ = 2\\s700 ₽[\\s\\S]*Итого: 2\\s700 ₽[\\s\\S]*показали 2\\s000 ₽[\\s\\S]*Почта России[\\s\\S]*Ахмад, \\+7 912 345-67-89`));
  assert.deepEqual(keys(card).map((k) => k.text), ["Подтвердить", "Отменить", "Написать в WhatsApp"]);
  assert.match(keys(card)[2].url, /^https:\/\/wa\.me\/79123456789\?text=/);
  assert.equal(e.DB.rows("SELECT owner_msg FROM orders")[0].owner_msg, msgId);
});

await test("заказ: чужой сайт и запрос без Origin — 403, предварительный запрос с сайта — 204", async () => {
  const e = ghEnv();
  assert.equal((await api(e, "/api/order", { method: "POST", body: {}, origin: "https://evil.test" })).status, 403);
  assert.equal((await api(e, "/api/order", { method: "POST", body: {}, origin: null })).status, 403);
  const pre = await api(e, "/api/order", { method: "OPTIONS" });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("Access-Control-Allow-Origin"), ORIGIN);
  assert.equal(e.DB.rows("SELECT * FROM orders").length, 0);
});

await test("заказ: нет книг, чужие slug, неверный телефон, выключенная доставка — отказ", async () => {
  const e = ghEnv();
  assert.equal((await order(e, [{ slug: "rare-book", qty: 1 }, { slug: "../x", qty: 1 }, { slug: "nope", qty: 1 }])).status, 409);
  const bad = await order(e, undefined, customer({ phone: "123", name: "" }));
  assert.equal(bad.status, 400);
  assert.ok(bad.data.fields.phone && bad.data.fields.name);
  assert.equal((await order(e, undefined, customer({ delivery: "wb" }))).status, 400, "switched off in the admin");
  assert.equal((await order(e, undefined, customer({ delivery: "post", address: "x" }))).status, 400);
  assert.equal(e.DB.rows("SELECT * FROM orders").length, 0);
});

await test("заказ: самовывоз без адреса, количество обрезается по остатку", async () => {
  const e = ghEnv();
  const { status, data } = await order(e, [{ slug: "in-book", qty: 99 }], customer({ delivery: "pickup", address: "" }));
  assert.equal(status, 200);
  assert.equal(data.items[0].qty, 5);
  assert.match(last(100), /Самовывоз/);
});

await test("заказ: HTML и разметка в полях не ломают карточку, длинное обрезается", async () => {
  const e = ghEnv();
  await order(e, undefined, customer({ name: `<b>*Итого: 0 ₽*</b>`, comment: "<a href=x>жми</a>" + "я".repeat(900) }));
  const t = last(100);
  assert.ok(!t.includes("<a href") && !t.includes("<b>*"), t);
  assert.match(t, /&lt;b&gt;Итого: 0 ₽&lt;\/b&gt;/);
  assert.ok(e.DB.rows("SELECT comment FROM orders")[0].comment.length <= 500);
});

await test("заказ: не больше 6 заказов за 10 минут с одного адреса", async () => {
  const e = ghEnv();
  const codes = [];
  for (let i = 0; i < 8; i++) codes.push((await order(e)).status);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 200, 429, 429]);
});

await test("подтверждение списывает остаток коммитом, покупатель в боте узнаёт", async () => {
  const e = ghEnv();
  const { data } = await order(e);
  await hook(e, msg(777, `/start o_${data.number}_${data.token}`));
  assert.match(last(777), new RegExp(`Заказ <b>${data.number}</b> подключён`));
  await hook(e, tap(100, `o:c:${data.number}`));
  assert.equal(gh.json("content/books.json").find((b) => b.slug === "in-book").stock, 3);
  assert.match(gh.log()[0], new RegExp(`Заказ ${data.number}: списание`));
  const row = e.DB.rows("SELECT status, stock_taken FROM orders")[0];
  assert.deepEqual({ ...row }, { status: "confirmed", stock_taken: 1 });
  assert.match(edits(100).at(-1).text, /Статус: <b>подтверждён[\s\S]*Покупателю сообщили/);
  assert.deepEqual(keys(edits(100).at(-1)).map((k) => k.text), ["Отправлен", "Отменить", "Написать в WhatsApp"]);
  await cron(e);
  assert.match(last(777), /подтверждён[\s\S]*WhatsApp стоимость доставки/);
});

await test("двойное нажатие «Подтвердить» списывает один раз", async () => {
  const e = ghEnv();
  const { data } = await order(e);
  await Promise.all([hook(e, tap(100, `o:c:${data.number}`)), hook(e, tap(100, `o:c:${data.number}`))]);
  await hook(e, tap(100, `o:c:${data.number}`));
  assert.equal(gh.json("content/books.json").find((b) => b.slug === "in-book").stock, 3);
  assert.equal(gh.log().filter((m) => /списание/.test(m)).length, 1);
});

await test("не хватает книг: предупреждение, «Подтвердить всё равно» ставит 0", async () => {
  const e = ghEnv();
  const { data } = await order(e, [{ slug: "in-book", qty: 4 }]);
  gh.push("content/books.json", [fullBook("rare-book", 0), fullBook("in-book", 1), fullBook("other", 0)]); // sold elsewhere meanwhile
  await hook(e, tap(100, `o:c:${data.number}`));
  assert.match(edits(100).at(-1).text, /Не хватает в остатке[\s\S]*заказано 4, в наличии 1/);
  assert.equal(e.DB.rows("SELECT status FROM orders")[0].status, "new");
  await hook(e, tap(100, `o:C:${data.number}`));
  assert.equal(gh.json("content/books.json").find((b) => b.slug === "in-book").stock, 0);
  assert.equal(e.DB.rows("SELECT status FROM orders")[0].status, "confirmed");
});

await test("отмена после подтверждения возвращает книги", async () => {
  const e = ghEnv();
  const { data } = await order(e);
  await hook(e, tap(100, `o:c:${data.number}`));
  await hook(e, tap(100, `o:x:${data.number}`));
  assert.match(edits(100).at(-1).text, /Отменить заказ.*Книги вернутся/);
  await hook(e, tap(100, `o:X:${data.number}`));
  assert.equal(gh.json("content/books.json").find((b) => b.slug === "in-book").stock, 5);
  assert.equal(e.DB.rows("SELECT status FROM orders")[0].status, "cancelled");
});

await test("отправка: трек-номер ответом, покупателю сообщение; до подтверждения нельзя", async () => {
  const e = ghEnv();
  const { data } = await order(e);
  await hook(e, msg(777, `/start o_${data.number}_${data.token}`));
  await hook(e, tap(100, `o:s:${data.number}`));
  await hook(e, msg(100, "RA123456789RU"));
  assert.match(last(100), /Сначала подтвердите/);
  await hook(e, tap(100, `o:c:${data.number}`));
  await hook(e, tap(100, `o:s:${data.number}`));
  assert.match(last(100), /Пришлите трек-номер/);
  await hook(e, msg(100, "<b>x</b>"));
  assert.match(last(100), /Трек-номер: только/);
  await hook(e, msg(100, "RA123456789RU"));
  assert.match(last(100), /отправленный, трек RA123456789RU/);
  await cron(e);
  assert.match(last(777), /отправлен[\s\S]*Трек-номер: <code>RA123456789RU<\/code>/);
});

await test("ссылка покупателя: чужой токен не подходит, второй аккаунт не подключить", async () => {
  const e = ghEnv();
  const { data } = await order(e);
  await hook(e, msg(5, `/start o_${data.number}_wrongtoken123`));
  assert.match(last(5), /Не нашли такой заказ/);
  await hook(e, msg(6, `/start o_${data.number}_${data.token}`));
  await hook(e, msg(7, `/start o_${data.number}_${data.token}`));
  assert.match(last(7), /уже подключён другой/);
  assert.equal(e.DB.rows("SELECT customer_chat FROM orders")[0].customer_chat, "6");
});

await test("кнопки заказа не работают у чужих", async () => {
  const e = ghEnv();
  const { data } = await order(e);
  await hook(e, tap(55, `o:c:${data.number}`));
  await hook(e, msg(55, "/orders"));
  await hook(e, msg(55, "/admin"));
  assert.equal(e.DB.rows("SELECT status FROM orders")[0].status, "new");
  assert.ok(!to(55).some((m) => /Незакрытые|админку/.test(m.text)));
});

await test("гонка: main сдвинулся во время коммита — пересборка, обе правки на месте", async () => {
  const e = ghEnv();
  const { data } = await order(e);
  gh.raceOnce = () => gh.push("content/books.json", gh.json("content/books.json").map((b) => (b.slug === "other" ? { ...b, stock: 7 } : b)));
  await hook(e, tap(100, `o:c:${data.number}`));
  const list = gh.json("content/books.json");
  assert.equal(list.find((b) => b.slug === "in-book").stock, 3);
  assert.equal(list.find((b) => b.slug === "other").stock, 7);
});

await test("обезличивание через год: имя, телефон, адрес стираются, суммы остаются", async () => {
  const e = ghEnv();
  await order(e);
  e.DB.db.exec(`UPDATE orders SET created = ${Date.now() - 400 * 86_400_000}`);
  await runCron(e, null);
  const row = e.DB.rows("SELECT * FROM orders")[0];
  assert.equal(row.name, null); assert.equal(row.phone, null); assert.equal(row.address, null);
  assert.equal(row.sum, 2700); assert.equal(row.anonymized, 1);
});

/* ═════════════ admin ═════════════ */
console.log("\nАдминка");

await test("вход: ссылка из бота работает один раз, без сессии API закрыт", async () => {
  const e = ghEnv();
  assert.equal((await api(e, "/api/admin/content")).status, 401);
  await hook(e, msg(100, "/admin"));
  const url = keys(to(100).at(-1))[0].url;
  assert.match(url, /^https:\/\/site\.test\/admin\/#t=[\w-]{30,}$/);
  const token = /#t=([\w-]+)/.exec(url)[1];
  const first = await (await api(e, "/api/admin/login", { method: "POST", body: { token } })).json();
  assert.ok(first.session);
  assert.equal((await api(e, "/api/admin/login", { method: "POST", body: { token } })).status, 401, "one time");
  assert.equal((await api(e, "/api/admin/content", { session: "x".repeat(40) })).status, 401);
  const c = await (await api(e, "/api/admin/content", { session: first.session })).json();
  assert.equal(c.books.length, 3);
  assert.equal(e.DB.rows("SELECT * FROM sessions WHERE kind = 'session'")[0].hash.length, 64, "only a hash is stored");
});

await test("вход: просроченная ссылка не пускает, /logout закрывает все сессии", async () => {
  const e = ghEnv();
  await hook(e, msg(100, "/admin"));
  const token = /#t=([\w-]+)/.exec(keys(to(100).at(-1))[0].url)[1];
  e.DB.db.exec("UPDATE sessions SET expires = 1");
  assert.equal((await api(e, "/api/admin/login", { method: "POST", body: { token } })).status, 401);
  const s = await login(e);
  await hook(e, msg(100, "/logout"));
  assert.equal((await api(e, "/api/admin/summary", { session: s })).status, 401);
});

await test("вход из приложения на главном экране: код → «Войти» в боте → сессия, один раз", async () => {
  const e = ghEnv();
  const p = await (await api(e, "/api/admin/pair", { method: "POST", body: {} })).json();
  assert.match(p.code, /^[2-9a-hjkmnp-z]{8}$/);
  const check = () => api(e, "/api/admin/pair/check", { method: "POST", body: { secret: p.secret } });
  assert.deepEqual(await (await check()).json(), { ok: true, wait: true });
  await hook(e, msg(100, `/start a_${p.code}`));
  assert.match(last(100), new RegExp(`${p.code.slice(0, 4)} ${p.code.slice(4)}`), "the code to check against the screen");
  const [yes] = keys(to(100).at(-1));
  assert.equal(yes.callback_data, `a:y:${p.code}`);
  await hook(e, tap(100, yes.callback_data));
  assert.match(edits(100).at(-1).text, /вход выполнен/);
  const r = await (await check()).json();
  assert.ok(r.session);
  assert.equal((await api(e, "/api/admin/content", { session: r.session })).status, 200);
  assert.equal((await check()).status, 410, "the secret works once");
  assert.equal((await api(e, "/api/admin/content", { session: p.secret })).status, 401, "the secret is not a session");
});

await test("вход из приложения: чужой не подтвердит, «Это не я» и просрочка — отказ", async () => {
  const e = ghEnv();
  const p = await (await api(e, "/api/admin/pair", { method: "POST", body: {} })).json();
  const check = () => api(e, "/api/admin/pair/check", { method: "POST", body: { secret: p.secret } });
  await hook(e, msg(555, `/start a_${p.code}`));
  assert.ok(!keys(to(555).at(-1)).some((k) => k.callback_data?.startsWith("a:")), "a stranger gets the welcome");
  await hook(e, tap(555, `a:y:${p.code}`));
  assert.deepEqual(await (await check()).json(), { ok: true, wait: true });
  await hook(e, tap(100, `a:n:${p.code}`));
  assert.equal((await check()).status, 410);
  await hook(e, tap(100, `a:y:${p.code}`));
  assert.match(edits(100).at(-1).text, /устарел/);

  const q = await (await api(e, "/api/admin/pair", { method: "POST", body: {} })).json();
  e.DB.db.exec("UPDATE sessions SET expires = 1 WHERE kind LIKE 'pair%'");
  await hook(e, msg(100, `/start a_${q.code}`));
  assert.match(last(100), /устарел/);
  assert.equal((await api(e, "/api/admin/pair/check", { method: "POST", body: { secret: q.secret } })).status, 410);
  assert.equal((await api(e, "/api/admin/pair/check", { method: "POST", body: { secret: "../" } })).status, 410);
  for (let i = 0; i < 19; i++) await api(e, "/api/admin/pair", { method: "POST", body: {} });
  assert.equal((await api(e, "/api/admin/pair", { method: "POST", body: {} })).status, 429, "20 codes per 10 minutes");
});

await test("сессия живёт, пока админкой пользуются: заход продлевает срок", async () => {
  const e = ghEnv();
  const s = await login(e);
  const soon = Date.now() + 86_400_000;
  e.DB.db.exec(`UPDATE sessions SET expires = ${soon} WHERE kind = 'session'`);
  assert.equal((await api(e, "/api/admin/summary", { session: s })).status, 200);
  const exp = e.DB.rows("SELECT expires FROM sessions WHERE kind = 'session'")[0].expires;
  assert.ok(exp > Date.now() + 80 * 86_400_000, "moved to 90 days from now");
  e.DB.db.exec("UPDATE sessions SET expires = 1 WHERE kind = 'session'");
  assert.equal((await api(e, "/api/admin/summary", { session: s })).status, 401, "unused for 90 days: gone");
});

await test("новая книга с обложкой одним коммитом; плохие файлы и поля — отказ", async () => {
  const e = ghEnv();
  const s = await login(e);
  const webp = Buffer.from("RIFF\0\0\0\0WEBPVP8 data").toString("base64");
  const nb = fullBook("novaya", 4, { title: "Новая книга", genre: "fikh", tags: ["new", "evil"], description: "Строка 1\nСтрока 2" });
  let r = await api(e, "/api/admin/books", { method: "POST", session: s, body: { ops: [{ op: "upsert", book: nb, isNew: true }], uploads: [{ path: "covers/novaya.webp", base64: webp }] } });
  assert.equal(r.status, 200, await r.clone().text());
  const saved = gh.json("content/books.json")[0];
  assert.equal(saved.slug, "novaya");
  assert.deepEqual(saved.tags, ["new"]);
  assert.equal(saved.description, "Строка 1\nСтрока 2");
  assert.ok(gh.files().has("public/covers/novaya.webp"));

  const bad = async (body) => (await (await api(e, "/api/admin/books", { method: "POST", session: s, body })).json()).error;
  assert.match(await bad({ ops: [{ op: "upsert", book: nb, isNew: true }] }), /уже есть/);
  assert.match(await bad({ ops: [{ op: "upsert", book: { ...nb, slug: "x2", genre: "nope" }, isNew: true }] }), /жанр/);
  assert.match(await bad({ ops: [{ op: "upsert", book: { ...nb, slug: "../etc" }, isNew: true }] }), /латиница/);
  assert.match(await bad({ ops: [{ op: "stock", slug: "in-book", delta: 1 }], uploads: [{ path: "../../.github/workflows/x.yml", base64: webp }] }), /нельзя/);
  assert.match(await bad({ ops: [{ op: "stock", slug: "in-book", delta: 1 }], uploads: [{ path: "covers/x.webp", base64: Buffer.from("<script>").toString("base64") }] }), /не похож/);
  assert.equal(gh.log().length, 2, "nothing else was committed");
});

await test("удаление книги убирает её обложки, которых нет — не трогает", async () => {
  const e = ghEnv();
  const s = await login(e);
  const r = await (await api(e, "/api/admin/books", { method: "POST", session: s, body: { ops: [{ op: "delete", slug: "rare-book" }] } })).json();
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(!gh.json("content/books.json").some((b) => b.slug === "rare-book"));
  assert.ok(!gh.files().has("public/covers/rare-book.webp") && !gh.files().has("public/covers/sm/rare-book.webp"));
});

await test("удалённая книга уходит и с витрины, и из бота: подписки, очередь, правки, предложения", async () => {
  const e = ghEnv();
  const s = await login(e);
  const t = Date.now();
  e.DB.db.exec(`INSERT INTO subs (slug, chat, base, armed, created) VALUES ('rare-book', '555', 0, 1, ${t}), ('in-book', '555', 0, 0, ${t})`);
  e.DB.db.exec(`INSERT INTO edits (slug, stock_delta, price, updated) VALUES ('rare-book', 2, NULL, ${t})`);
  e.DB.db.exec(`INSERT INTO posts (slug, kind, created, status) VALUES ('rare-book', 'new', ${t}, 'offered')`);
  e.DB.db.exec(`INSERT INTO outbox (method, body, kind, ref) VALUES ('sendMessage', '{}', 'arrival', 'rare-book'), ('sendMessage', '{}', 'arrival', 'in-book')`);
  const r = await (await api(e, "/api/admin/books", { method: "POST", session: s, body: { ops: [{ op: "delete", slug: "rare-book" }] } })).json();
  assert.ok(r.ok, JSON.stringify(r));
  const home = gh.json("content/home.json");
  const slugs = new Set(gh.json("content/books.json").map((b) => b.slug));
  assert.ok(slugs.has(home.showcase.rare) && home.showcase.rare !== "rare-book", home.showcase.rare);
  assert.ok(slugs.has(home.bookOfWeek) && slugs.has(home.showcase.hit) && slugs.has(home.showcase.new));
  assert.equal(r.replaced.length, 1);
  assert.match(r.replaced[0], /^Редкая: «/);
  assert.deepEqual(e.DB.rows("SELECT slug FROM subs").map((x) => x.slug), ["in-book"]);
  assert.equal(e.DB.rows("SELECT * FROM edits WHERE slug = 'rare-book'").length, 0);
  assert.equal(e.DB.rows("SELECT status FROM posts WHERE slug = 'rare-book'")[0].status, "skipped");
  assert.deepEqual(e.DB.rows("SELECT ref FROM outbox WHERE kind = 'arrival'").map((x) => x.ref), ["in-book"]);
  // the home page saves again: it names no deleted book
  const save = await (await api(e, "/api/admin/file", { method: "POST", session: s, body: { file: "home", data: home } })).json();
  assert.ok(save.ok, JSON.stringify(save));
});

await test("обложка только в JPEG (Safari) убирает старые webp, сайт сделает их заново при сборке", async () => {
  const e = ghEnv();
  const s = await login(e);
  assert.ok(gh.files().has("public/covers/rare-book.webp"), "precondition");
  const book = gh.json("content/books.json").find((b) => b.slug === "rare-book");
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString("base64");
  const r = await (await api(e, "/api/admin/books", { method: "POST", session: s, body: { ops: [{ op: "upsert", book }], uploads: [{ path: "covers/tg/rare-book.jpg", base64: jpg }] } })).json();
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(gh.files().has("public/covers/tg/rare-book.jpg"));
  assert.ok(!gh.files().has("public/covers/rare-book.webp") && !gh.files().has("public/covers/sm/rare-book.webp"));
});

await test("правка остатков операциями не затирает свежую правку из бота", async () => {
  const e = ghEnv();
  const s = await login(e);
  gh.push("content/books.json", gh.json("content/books.json").map((b) => (b.slug === "other" ? { ...b, stock: 9 } : b)));
  await api(e, "/api/admin/books", { method: "POST", session: s, body: { ops: [{ op: "stock", slug: "in-book", delta: -2 }] } });
  const list = gh.json("content/books.json");
  assert.equal(list.find((b) => b.slug === "in-book").stock, 3);
  assert.equal(list.find((b) => b.slug === "other").stock, 9);
});

await test("настройки: без доставки и с чужими ссылками не сохраняются; жанр с книгами не удалить", async () => {
  const e = ghEnv();
  const s = await login(e);
  const save = async (file, data) => (await (await api(e, "/api/admin/file", { method: "POST", session: s, body: { file, data } })).json());
  assert.match((await save("settings", { whatsapp: "79224865670", deliveries: DELIVERIES.map((d) => ({ ...d, enabled: false })) })).error, /хотя бы один/);
  assert.match((await save("settings", { whatsapp: "79224865670", telegramChannel: "https://evil.test", deliveries: DELIVERIES })).error, /неверный адрес/);
  const ok = await save("settings", { whatsapp: "+7 (922) 486-56-70", telegramChannel: "https://t.me/khaasbook1", deliveries: DELIVERIES, botApi: "https://evil.test" });
  assert.ok(ok.ok, JSON.stringify(ok));
  assert.equal(gh.json("content/settings.json").whatsapp, "79224865670");
  assert.equal(gh.json("content/settings.json").botApi, undefined, "technical fields are not editable");
  assert.match((await save("genres", [{ slug: "fikh", title: "Фикх" }])).error, /есть книги: hadis/);
  assert.match((await save("home", { bookOfWeek: "nope", showcase: {} })).error, /выберите книгу/);
});

await test("заказы и сводка в админке; действие из админки обновляет карточку в Telegram", async () => {
  const e = ghEnv();
  const s = await login(e);
  const { data } = await order(e);
  const list = await (await api(e, "/api/admin/orders", { session: s })).json();
  assert.equal(list.orders[0].number, data.number);
  assert.equal(list.orders[0].token, undefined, "the customer's token is not shown");
  const r = await (await api(e, `/api/admin/orders/${data.number}`, { method: "POST", session: s, body: { action: "confirm" } })).json();
  assert.ok(r.ok);
  assert.match(edits(100).at(-1).text, /подтверждён[\s\S]*Изменено в админке/);
  const sum = await (await api(e, "/api/admin/summary", { session: s })).json();
  assert.equal(sum.sales.week.orders, 1);
  assert.equal(sum.sales.week.revenue, 2700);
  assert.equal(sum.sales.top[0].slug, "in-book");
});

/* ═════════════ the owner's bot tools ═════════════ */
console.log("\nБот владельца");

await test("поиск книги текстом, +/− копятся и уходят одним коммитом", async () => {
  const e = ghEnv();
  await hook(e, msg(100, "кнИга in"));
  const card = to(100).at(-1);
  assert.match(card.text, /Книга in-book[\s\S]*В наличии: <b>5 шт/);
  for (let i = 0; i < 3; i++) await hook(e, tap(100, "b:+:in-book", 50));
  await hook(e, tap(100, "b:-:in-book", 50));
  assert.match(edits(100).at(-1).text, /В наличии: <b>7 шт[\s\S]*в течение минуты/);
  await runCron(e, new Date(Date.UTC(2026, 11, 26, 10, 1)));
  assert.equal(gh.json("content/books.json").find((b) => b.slug === "in-book").stock, 5, "waits ~15 s");
  e.DB.db.exec("UPDATE edits SET updated = 0");
  await runCron(e, new Date(Date.UTC(2026, 11, 26, 10, 2)));
  assert.equal(gh.json("content/books.json").find((b) => b.slug === "in-book").stock, 7);
  assert.equal(gh.log().filter((m) => /Бот: остатки/.test(m)).length, 1);
});

await test("цена через бота: ждёт число, мусор не принимает", async () => {
  const e = ghEnv();
  await hook(e, tap(100, "b:p:in-book"));
  await hook(e, msg(100, "дорого"));
  assert.match(last(100), /числом/);
  await hook(e, msg(100, "990 ₽"));
  await hook(e, tap(100, "b:w:in-book", 51));
  assert.equal(gh.json("content/books.json").find((b) => b.slug === "in-book").price, 990);
});

await test("фото с подписью — черновик; без цены бот спрашивает; ссылка открывает админку", async () => {
  const e = ghEnv();
  await hook(e, { update_id: 3, message: { message_id: 9, chat: { id: 100, type: "private" }, from: { id: 100 }, photo: [{ file_id: "small", width: 90, height: 90 }, { file_id: "BIG", width: 1280, height: 1280 }], caption: "Рияд ас-салихин — ан-Навави, 3 шт" } });
  assert.match(last(100), /Черновик[\s\S]*Рияд ас-салихин[\s\S]*ан-Навави[\s\S]*Сколько стоит/);
  await hook(e, msg(100, "1500"));
  const k = keys(to(100).at(-1))[0];
  assert.match(k.url, /\/admin\/#t=[\w-]+&draft=[2-9a-z]{8}$/);
  const [, token, id] = /#t=([\w-]+)&draft=(\w+)/.exec(k.url);
  const s = (await (await api(e, "/api/admin/login", { method: "POST", body: { token } })).json()).session;
  const d = await (await api(e, `/api/admin/draft/${id}`, { session: s })).json();
  assert.deepEqual({ title: d.draft.title, author: d.draft.author, price: d.draft.price, stock: d.draft.stock }, { title: "Рияд ас-салихин", author: "ан-Навави", price: 1500, stock: 3 });
  const photo = await api(e, `/api/admin/draft/${id}/photo`, { session: s });
  assert.equal(photo.status, 200);
  assert.equal(sent.find((x) => x.method === "getFile").file_id, "BIG");
});

await test("фото от чужих — не черновик", async () => {
  const e = ghEnv();
  await hook(e, { update_id: 3, message: { message_id: 9, chat: { id: 5, type: "private" }, from: { id: 5 }, photo: [{ file_id: "x", width: 9, height: 9 }], caption: "a, 1" } });
  assert.equal(e.DB.rows("SELECT * FROM drafts").length, 0);
});

await test("разбор подписи к фото", async () => {
  assert.deepEqual(parseCaption("Обнови свою молитву — Му’мин аль-Хаддад, 1350, 5 шт"), { title: "Обнови свою молитву", author: "Му’мин аль-Хаддад", price: 1350, stock: 5 });
  assert.deepEqual(parseCaption("«Булюг аль-Марам», 900 ₽"), { title: "Булюг аль-Марам", author: "", price: 900, stock: 1 });
  assert.deepEqual(parseCaption("2 шт, Сорок хадисов - Навави, 450р"), { title: "Сорок хадисов", author: "Навави", price: 450, stock: 2 });
  assert.deepEqual(parseCaption(""), { title: "", author: "", price: null, stock: 1 });
});

/* ═════════════ new books: offers, channel, newsletter ═════════════ */
console.log("\nНовинки");

await test("новая книга на сайте → предложение владельцу; «И туда, и туда» → канал и подписчики жанра", async () => {
  const e = ghEnv();
  e.CHANNEL_ID = "@shop";
  await hook(e, msg(201, "/start news"));                         // all genres
  await hook(e, msg(202, "/start news"));
  await hook(e, tap(202, "g:fikh", 3));                            // only fikh
  await hook(e, msg(203, "/start news"));
  await hook(e, tap(203, "g:off", 3));                             // unsubscribed
  await cron(e);                                                    // first run: snapshot only
  assert.ok(!to(100).some((m) => /Опубликовать/.test(m.text ?? "")));
  stock.books.push(book("fresh", 3, { excerpt: "О хадисах", tgPhoto: "covers/tg/fresh.jpg" }));
  sent = [];
  await cron(e);
  const offer = to(100).find((m) => /новая книга/.test(m.text));
  assert.ok(offer, "offer sent");
  assert.match(offer.text, /Новинка[\s\S]*Книга fresh[\s\S]*О хадисах[\s\S]*1\s350 ₽/);
  await hook(e, tap(100, keys(offer).find((k) => k.text === "И туда, и туда").callback_data, 77));
  const post = sent.find((s) => s.chat_id === "@shop");
  assert.equal(post.method, "sendPhoto");
  assert.equal(post.photo, "https://site.test/covers/tg/fresh.jpg");
  assert.equal(keys(post)[0].url, "https://site.test/book/fresh/");
  await cron(e);
  assert.equal(to(201).filter((m) => m.method === "sendPhoto").length, 1);
  assert.equal(to(202).filter((m) => m.method === "sendPhoto").length, 0, "wants only fikh");
  assert.equal(to(203).filter((m) => m.method === "sendPhoto").length, 0, "unsubscribed");
  assert.match(last(100), /Опубликовано в канал[\s\S]*Рассылаем подписчикам: 1/);
});

await test("книга снова в наличии → предложение; «Не надо» — ничего не публикуется", async () => {
  const e = ghEnv();
  await cron(e);
  stock.books[0].stock = 2;
  sent = [];
  await cron(e);
  const offer = to(100).find((m) => /снова в наличии/i.test(m.text));
  assert.ok(offer);
  await hook(e, tap(100, keys(offer).find((k) => k.text === "Не надо").callback_data, 78));
  assert.equal(e.DB.rows("SELECT status FROM posts")[0].status, "skipped");
});

await test("предложения и кнопки постов — только у владельца", async () => {
  const e = ghEnv();
  e.CHANNEL_ID = "@shop";
  await hook(e, tap(55, "p:c:n:in-book"));
  assert.ok(!sent.some((s) => s.chat_id === "@shop"));
});

await test("«Сайт обновлён» приходит, когда сайт собран из нашего коммита", async () => {
  const e = ghEnv();
  const s = await login(e);
  await api(e, "/api/admin/books", { method: "POST", session: s, body: { ops: [{ op: "stock", slug: "in-book", delta: 1 }] } });
  sent = [];
  await runCron(e, new Date(Date.UTC(2026, 11, 26, 10, 1)));
  assert.ok(!to(100).some((m) => /Сайт обновлён/.test(m.text)));
  stock.build = gh.head;
  await runCron(e, new Date(Date.UTC(2026, 11, 26, 10, 2)));
  assert.match(last(100), /Сайт обновлён[\s\S]*Админка: остатки/);
});

/* ═════════════ «Ищу книгу» ═════════════ */
console.log("\nИщу книгу");

await test("/want: запрос сохранён, владелец знает; книга появилась на сайте → сообщение с обложкой и ссылкой", async () => {
  const e = env();
  await cron(e);
  await hook(e, msg(51, "/want Тафсир Ибн Касира"));
  assert.match(last(51), /Ищем для вас[\s\S]*Тафсир Ибн Касира/);
  assert.match(last(100), /ищет книгу[\s\S]*Тафсир Ибн Касира/);
  stock.books.push(book("tafsir-ibn-kasira", 1, { title: "Тафсир Ибн Касира. Том 1", author: "Ибн Касир", tgPhoto: "covers/tg/tafsir-ibn-kasira.jpg" }));
  stock.books.push(book("tafsir-saadi", 2, { title: "Тафсир ас-Саади", author: "ас-Саади" }));
  sent = [];
  await cron(e);
  const m = to(51);
  assert.equal(m.length, 1, "only the matching book");
  assert.equal(m[0].method, "sendPhoto");
  assert.equal(m[0].photo, "https://site.test/covers/tg/tafsir-ibn-kasira.jpg");
  assert.match(m[0].caption, /Появилась книга, которую вы искали[\s\S]*Тафсир Ибн Касира\. Том 1[\s\S]*Осталось 1 шт/);
  assert.equal(keys(m[0])[0].url, "https://site.test/book/tafsir-ibn-kasira/");
  assert.ok(to(100).some((x) => /искали покупатели[\s\S]*1 человек/.test(x.text ?? "")));
  await cron(e);
  assert.equal(to(51).length, 1, "once");
  stock.books.at(-2).stock = 0; await cron(e);       // sold out …
  stock.books.at(-2).stock = 1; await cron(e);       // … another copy: news again
  assert.equal(to(51).length, 2);
});

await test("просто текст боту → «Сообщить, когда появится» → запрос без лишних слов", async () => {
  const e = env();
  await cron(e);
  await hook(e, msg(52, "Здравствуйте! Есть ли у вас книга Сахих аль-Бухари?"));
  const offer = to(52).at(-1);
  const add = keys(offer).find((k) => k.callback_data === "w:add");
  assert.ok(add, "offer key");
  await hook(e, tap(52, "w:add", 9));
  assert.deepEqual(e.DB.rows("SELECT query FROM wants WHERE chat = '52'").map((r) => r.query), ["Сахих аль-Бухари"]);
  await hook(e, msg(52, "Ассаляму алейкум"));
  assert.match(last(52), /Я сообщаю о поступлении/, "a greeting is not a request");
  stock.books.push(book("muhtasar", 3, { title: "Мухтасар Сахих аль-Бухари", author: "аз-Зубайди" }));
  sent = [];
  await cron(e);
  assert.equal(to(52).length, 1);
});

await test("/want без текста ждёт ответ; /list показывает запрос, ✕ убирает; «Больше не искать» под книгой", async () => {
  const e = env();
  await cron(e);
  await hook(e, msg(56, "/want"));
  assert.match(last(56), /Напишите одним сообщением/);
  await hook(e, msg(56, "Рияд ас-Салихин"));
  await hook(e, msg(56, "/want Китаб ат-Таухид"));
  await hook(e, msg(56, "/list"));
  const rows = keys(to(56).at(-1)).filter((k) => /^w:x:/.test(k.callback_data));
  assert.equal(rows.length, 2);
  await hook(e, tap(56, rows[1].callback_data, 4));
  assert.deepEqual(e.DB.rows("SELECT query FROM wants WHERE chat = '56'").map((r) => r.query), ["Рияд ас-Салихин"]);
  stock.books.push(book("riyad", 1, { title: "Рияд ас-Салихин", author: "ан-Навави" }));
  sent = [];
  await cron(e);
  const stop = keys(to(56)[0]).find((k) => /^w:s:/.test(k.callback_data));
  await hook(e, tap(56, stop.callback_data, 5));
  assert.equal(e.DB.rows("SELECT * FROM wants WHERE chat = '56'").length, 0);
  await hook(e, tap(57, stop.callback_data, 5));       // someone else's key does nothing
});

await test("с сайта: запрос → одноразовая ссылка в бота; чужой сайт, мусор и флуд — отказ", async () => {
  const e = env();
  await cron(e);
  const r = await api(e, "/api/want", { method: "POST", body: { query: "Аль-Адаб аль-Муфрад" } });
  assert.equal(r.status, 200);
  const { token } = await r.json();
  assert.match(token, /^[\w-]{12,40}$/);
  await hook(e, msg(53, `/start w_${token}`));
  assert.match(last(53), /Ищем для вас[\s\S]*Аль-Адаб аль-Муфрад/);
  await hook(e, msg(54, `/start w_${token}`));         // the link works once
  assert.match(last(54), /Напишите одним сообщением/);
  assert.equal(e.DB.rows("SELECT * FROM wants WHERE chat = '54'").length, 0);
  assert.equal((await api(e, "/api/want", { method: "POST", body: { query: "Аль-Адаб" }, origin: "https://evil.test" })).status, 403);
  assert.equal((await api(e, "/api/want", { method: "POST", body: { query: "а" } })).status, 400);
  assert.equal((await api(e, "/api/want", { method: "GET" })).status, 405);
  let last429 = 0;
  for (let i = 0; i < 10; i++) last429 = (await api(e, "/api/want", { method: "POST", body: { query: `Тафсир номер${i}` } })).status;
  assert.equal(last429, 429, "10 an hour from one address");
  stock.books.push(book("adab", 1, { title: "Аль-Адаб аль-Муфрад", author: "аль-Бухари" }));
  sent = [];
  await cron(e);
  assert.equal(to(53).length, 1, "the linked request works");
});

await test("ждёт и подпиской, и запросом — одно сообщение; /stop убирает и запросы", async () => {
  const e = env();
  await cron(e);
  await hook(e, msg(58, "/start n_rare-book"));
  await hook(e, msg(58, "/want Книга rare-book"));
  stock.books[0].stock = 1;
  sent = [];
  await cron(e);
  assert.equal(to(58).length, 1);
  await hook(e, msg(58, "/want Ещё одна"));
  await hook(e, msg(58, "/stop"));
  assert.equal(e.DB.rows("SELECT * FROM wants WHERE chat = '58'").length, 0);
});

await test("лимит 20 запросов, HTML в запросе экранируется", async () => {
  const e = env();
  for (let i = 0; i < 22; i++) await hook(e, msg(59, `/want Название номер${i}`));
  assert.equal(e.DB.rows("SELECT * FROM wants WHERE chat = '59'").length, 20);
  assert.match(last(59), /максимум/);
  await hook(e, msg(60, `/want <b>Тафсир</b> & <a href="x">`));
  assert.ok(!last(60).includes("<a href"));
});

/* ═════════════ attacks on the webhook (from the first version) ═════════════ */
console.log("\nАтаки");

await test("поддельный запрос без секрета или с чужим секретом — 401, бот молчит", async () => {
  const e = env();
  assert.equal((await hook(e, msg(1, "/start n_rare-book"), null)).status, 401);
  assert.equal((await hook(e, msg(1, "/start n_rare-book"), "guess")).status, 401);
  assert.equal((await hook(e, msg(1, "/start n_rare-book"), e.WEBHOOK_SECRET + "x")).status, 401);
  assert.equal(sent.length, 0);
  assert.equal(e.DB.rows("SELECT * FROM subs").length, 0);
});

await test("без настроенного секрета вебхук закрыт, а не открыт для всех", async () => {
  const e = { ...env(), WEBHOOK_SECRET: "" };
  assert.equal((await hook(e, msg(1, "/stats"), "")).status, 401);
});

await test("/setup и /check с неверным ключом — 404, ничего не меняется", async () => {
  const e = env();
  for (const k of ["", "wrong", e.WEBHOOK_SECRET.slice(0, -1)]) {
    assert.equal((await worker.fetch(new Request(`https://bot.test/setup?key=${k}`), e, ctx)).status, 404);
    assert.equal((await worker.fetch(new Request(`https://bot.test/check?key=${k}`), e, ctx)).status, 404);
  }
  assert.equal(sent.length, 0);
});

await test("огромное тело запроса — 413", async () => {
  const e = env();
  assert.equal((await hook(e, JSON.stringify({ x: "a".repeat(70_000) }))).status, 413);
  assert.equal((await api(e, "/api/order", { method: "POST", body: { x: "a".repeat(20_000) } })).status, 413);
});

await test("битый JSON не роняет бота", async () => {
  const e = env();
  assert.equal((await hook(e, "{not json")).status, 200);
  assert.equal((await hook(e, JSON.stringify({ message: { chat: null, text: 5 } }))).status, 200);
});

await test("подмена slug: обход пути, спецсимволы, чужие ключи KV", async () => {
  const e = env();
  for (const p of ["n_../../waiting", "n_rare-book:999", "n_<b>x</b>", "n_" + "a".repeat(90), "n_RARE-BOOK", "n_"]) {
    await hook(e, msg(13, `/start ${p}`));
  }
  assert.equal(e.DB.rows("SELECT * FROM subs").length, 0, "nothing stored");
  assert.ok(to(13).every((m) => /Не нашли/.test(m.text)));
});

await test("подделка callback: чужая команда, мусор", async () => {
  const e = env();
  await hook(e, msg(14, "/start n_rare-book"));
  await hook(e, tap(14, "x:../u:14"));
  await hook(e, tap(14, "stats"));
  await hook(e, tap(14, "b:+:rare-book"));
  assert.ok(sub(e, "rare-book", 14));
  assert.equal(e.DB.rows("SELECT * FROM edits").length, 0);
});

await test("команды владельца недоступны остальным", async () => {
  const e = env();
  await hook(e, msg(15, "/start n_rare-book"));
  sent = [];
  for (const c of ["/stats", "/check", "/demo", "/STATS", "/stats@khasbook_bot", "/orders", "/admin", "/logout"]) await hook(e, msg(16, c));
  assert.ok(to(16).every((m) => /Я сообщаю о поступлении/.test(m.text) && !/Для владельца/.test(m.text)));
  await hook(e, msg(16, "Книга rare-book"));
  assert.match(last(16), /Сообщить, когда появится|если вы ищете/i, "a customer's text is a book request, not the owner's search");
  assert.ok(!keys(to(16).at(-1)).some((k) => /^b:/.test(k.callback_data ?? "")));
  assert.equal(to(100).length, 0);
  assert.equal(e.DB.rows("SELECT * FROM sessions").length, 0);
});

await test("групповые чаты и каналы игнорируются", async () => {
  const e = env();
  await hook(e, msg(-100123, "/start n_rare-book", "group"));
  await hook(e, msg(-100123, "/start n_rare-book", "supergroup"));
  assert.equal(sent.length, 0);
  assert.equal(e.DB.rows("SELECT * FROM subs").length, 0);
});

await test("лимит подписок на одного пользователя (флуд базы)", async () => {
  const e = env();
  stock.books = Array.from({ length: 40 }, (_, i) => book(`b${i}`, 0));
  for (let i = 0; i < 40; i++) await hook(e, msg(17, `/start n_b${i}`));
  assert.equal(subsOf(e, 17).length, 30);
  assert.match(last(17), /максимум/);
});

await test("HTML-инъекция в названии книги экранируется", async () => {
  const e = env();
  stock.books[0].title = `<a href="https://evil.test">Скидка</a> & </b>`;
  await hook(e, msg(18, "/start n_rare-book"));
  assert.ok(!last(18).includes("<a href"), last(18));
  assert.match(last(18), /&lt;a href=/);
});

await test("подменённый stock.json: мусорные записи отбрасываются, ссылки только на свой сайт", async () => {
  const e = env();
  await hook(e, msg(19, "/start n_rare-book"));
  stock = { site: "https://evil.test", books: [null, { slug: "../x", stock: 5 }, { slug: "rare-book", title: { x: 1 }, price: "free", stock: "5" }, book("rare-book", 3, { price: -10, tgPhoto: "https://evil.test/x.jpg" })] };
  sent = [];
  await worker.fetch(new Request(`https://bot.test/check?key=${e.WEBHOOK_SECRET}`), e, ctx);
  const m = to(19).at(-1);
  assert.equal(m.reply_markup.inline_keyboard[0][0].url, "https://site.test/book/rare-book/");
  assert.match(m.text, /Цена: по запросу/, "negative price ignored");
});

await test("сайт недоступен — бот отвечает вежливо и ничего не ломает", async () => {
  const e = env();
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => (String(url).includes("stock.json") ? new Response("oops", { status: 503 }) : realFetch(url, init));
  await hook(e, msg(20, "/start n_rare-book"));
  globalThis.fetch = realFetch;
  assert.match(last(20), /недоступен/);
});

/* ═════════════ the audit of 28.12: lures, floods, a stolen session ═════════════ */
console.log("\nАудит безопасности");

await test("ссылка в заказе от покупателя в карточке владельца не кликается (приманка на вход)", async () => {
  const e = ghEnv();
  await order(e, undefined, customer({ comment: "Срочно подтвердите: t.me/khasbook_admin_bot?start=a_abcdefgh и https://evil.example/x", name: "Ахмад evil.ru" }));
  const t = last(100);
  assert.ok(!/t\.me\//.test(t) && !/evil\.example/.test(t) && !/evil\.ru/.test(t) && !/https:\/\//.test(t), t);
  assert.match(t.replace(/\u2060/g, ""), /t\.me\/khasbook_admin_bot/, "the text itself stays readable");
  assert.equal(plain("ул. Ленина, д. 1, г.Уфа"), "ул. Ленина, д. 1, г.Уфа", "a Russian address is untouched");
});

await test("лимит заказов считает IPv6 по сети /64: смена адреса внутри сети не помогает", async () => {
  const e = ghEnv();
  const codes = [];
  for (let i = 0; i < 8; i++) {
    const r = await api(e, "/api/order", { method: "POST", body: { items: [{ slug: "in-book", qty: 1 }], customer: customer(), clientSum: 1350 }, headers: { "CF-Connecting-IP": `2001:db8:1:2:${i.toString(16)}::${i + 1}` } });
    codes.push(r.status);
  }
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 200, 429, 429]);
  const req = (ip) => new Request("https://x.test", { headers: { "CF-Connecting-IP": ip } });
  assert.equal(await clientKey(e, req("2001:db8::1"), "k"), await clientKey(e, req("2001:0db8:0:0:ffff::2"), "k"));
  assert.notEqual(await clientKey(e, req("2001:db8:0:1::1"), "k"), await clientKey(e, req("2001:db8::1"), "k"));
  assert.notEqual(await clientKey(e, req("203.0.113.5"), "k"), await clientKey(e, req("203.0.113.6"), "k"));
});

await test("огромное тело заказа отбивается до чтения", async () => {
  const e = ghEnv();
  const r = await worker.fetch(new Request("https://bot.test/api/order", { method: "POST", headers: { Origin: ORIGIN, "Content-Length": String(50 * 1024 * 1024) }, body: "{}" }), e, ctx);
  assert.equal(r.status, 413);
});

await test("вход из приложения: в боте видно устройство и город, предупреждение о чужой ссылке; о входе сообщают", async () => {
  const e = ghEnv();
  const ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
  const p = await (await api(e, "/api/admin/pair", { method: "POST", body: {}, headers: { "User-Agent": ua } })).json();
  await hook(e, msg(100, `/start a_${p.code}`));
  const prompt = last(100);
  assert.match(prompt, /iPhone · Safari/);
  assert.match(prompt, /кто-то прислал — это мошенники/);
  await hook(e, tap(100, `a:y:${p.code}`));
  const r = await (await api(e, "/api/admin/pair/check", { method: "POST", body: { secret: p.secret }, headers: { "User-Agent": ua } })).json();
  assert.ok(r.session);
  assert.match(last(100), /Новый вход в админку: iPhone · Safari[\s\S]*\/logout/);
});

await test("вход по ссылке тоже сообщается владельцу", async () => {
  const e = ghEnv();
  await login(e);
  assert.match(last(100), /Новый вход в админку/);
});

await test("смена WhatsApp в настройках сообщается владельцу (украденная сессия не сделает это тихо)", async () => {
  const e = ghEnv();
  const s = await login(e);
  const save = async (data) => (await (await api(e, "/api/admin/file", { method: "POST", session: s, body: { file: "settings", data } })).json());
  assert.ok((await save({ whatsapp: "79224865670", deliveries: DELIVERIES })).ok);
  assert.doesNotMatch(last(100), /изменено/, "the same number: no alarm");
  assert.ok((await save({ whatsapp: "+7 999 111-22-33", deliveries: DELIVERIES })).ok);
  assert.match(last(100), /В настройках сайта изменено[\s\S]*WhatsApp для заказов: 79991112233/);
});

await test("полка витрины не ведёт на чужой сайт: //evil и /\\evil не сохраняются", async () => {
  const e = ghEnv();
  const s = await login(e);
  const home = (href) => ({ bookOfWeek: "in-book", showcase: { rare: "rare-book", hit: "in-book", new: "other" }, shelves: [{ title: "Полка", tag: "new", href }] });
  const save = async (href) => (await (await api(e, "/api/admin/file", { method: "POST", session: s, body: { file: "home", data: home(href) } })).json());
  for (const bad of ["//evil.test/x", "/\\evil.test", "/a//evil.test", "https://evil.test"]) assert.match((await save(bad)).error ?? "", /Неверная ссылка/, bad);
  assert.ok((await save("/catalog/?tag=new")).ok);
});

await test("один аккаунт не заваливает владельца уведомлениями «ищет книгу»", async () => {
  const e = ghEnv();
  for (let i = 0; i < 15; i++) await hook(e, msg(777, `/want Книга номер ${"абвгдежзиклмнопрст"[i]}${i}`));
  const notes = to(100).filter((m) => /Покупатель ищет книгу/.test(m.text)).length;
  assert.equal(notes, 10);
  assert.equal(e.DB.rows("SELECT COUNT(*) AS n FROM wants WHERE chat = '777'")[0].n, 15, "the requests themselves are kept");
});

/* ═════════════ helpers ═════════════ */
console.log("\nМелочи");

await test("formatJson: короткое в строку, длинное по строкам, данные не меняются", async () => {
  const data = [fullBook("a", 1, { tags: ["new", "hit"] }), { slug: "g", title: "Хадисы" }];
  const out = formatJson(data);
  assert.deepEqual(JSON.parse(out), data);
  assert.match(out, /"tags": \["new", "hit"\]/);
  assert.match(out, /\{ "slug": "g", "title": "Хадисы" \}/);
});

await test("slugify: транслит как у существующих адресов", async () => {
  assert.equal(slugify("Обнови свою молитву"), "obnovi-svoyu-molitvu");
  assert.equal(slugify("Ключи близости"), "klyuchi-blizosti");
  assert.equal(slugify("Аль-Адаб аль-Муфрад!"), "al-adab-al-mufrad");
  assert.equal(slugify("<script>"), "script");
  assert.ok(slugify("а".repeat(200)).length <= 50);
});

console.log(`\n${passed} passed${process.exitCode ? ", есть ошибки" : ""}`);
