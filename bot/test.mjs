// Offline tests for the notification bot: fake Telegram, fake KV, fake site. Run: npm run test:bot
import assert from "node:assert/strict";
import worker from "./worker.js";

/* ── fakes ── */
class FakeKV {
  constructor() { this.m = new Map(); this.meta = new Map(); this.writes = 0; }
  async get(k) { return this.m.has(k) ? this.m.get(k) : null; }
  async put(k, v, opts = {}) { this.writes++; this.m.set(k, String(v)); if (opts.metadata) this.meta.set(k, opts.metadata); else this.meta.delete(k); }
  async delete(k) { this.m.delete(k); this.meta.delete(k); }
  async list({ prefix = "", cursor } = {}) {
    const all = [...this.m.keys()].filter((k) => k.startsWith(prefix)).sort();
    const start = cursor ? Number(cursor) : 0, page = all.slice(start, start + 2); // tiny pages: exercises paging
    const done = start + 2 >= all.length;
    return { keys: page.map((name) => ({ name, ...(this.meta.has(name) && { metadata: this.meta.get(name) }) })), list_complete: done, cursor: done ? undefined : String(start + 2) };
  }
}

let stock;           // what <site>/stock.json returns
let sent = [];       // every Telegram API call
let blocked = new Set(), flaky = new Set();
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.startsWith("https://site.test/stock.json")) return new Response(JSON.stringify(stock), { status: 200 });
  const m = /^https:\/\/api\.telegram\.org\/botTOKEN\/(\w+)$/.exec(url);
  if (m) {
    const body = JSON.parse(init.body);
    sent.push({ method: m[1], ...body });
    if (m[1] === "sendMessage" && blocked.has(String(body.chat_id))) return Response.json({ ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" });
    if (m[1] === "sendMessage" && flaky.has(String(body.chat_id))) return Response.json({ ok: false, error_code: 429, description: "Too Many Requests" });
    return Response.json({ ok: true, result: {} });
  }
  throw new Error("unexpected fetch " + url);
};

const env = () => ({ BOT_TOKEN: "TOKEN", WEBHOOK_SECRET: "s3cr3t-WEBHOOK-value-0123456789", OWNER_CHAT_ID: "100", SITE_URL: "https://site.test", SUBS: new FakeKV() });
const pending = [];
const ctx = { waitUntil: (p) => pending.push(p) };
const cron = async (e) => { await worker.scheduled({}, e, ctx); await Promise.all(pending.splice(0)); };
const book = (slug, stockN, extra = {}) => ({ slug, title: `Книга ${slug}`, author: "Автор", price: 1350, stock: stockN, ...extra });

const hook = (e, update, secret = e.WEBHOOK_SECRET, headers = {}) =>
  worker.fetch(new Request("https://bot.test/telegram", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(secret != null && { "X-Telegram-Bot-Api-Secret-Token": secret }), ...headers },
    body: typeof update === "string" ? update : JSON.stringify(update),
  }), e, ctx);
const msg = (chat, text, type = "private") => ({ update_id: 1, message: { message_id: 1, chat: { id: chat, type }, from: { id: chat }, text } });
const to = (chat) => sent.filter((s) => s.method === "sendMessage" && String(s.chat_id) === String(chat));
const last = (chat) => to(chat).at(-1)?.text ?? "";

let passed = 0;
async function test(name, fn) {
  sent = []; blocked = new Set(); flaky = new Set();
  stock = { books: [book("rare-book", 0), book("in-book", 5), book("other", 0)] };
  try { await fn(); passed++; console.log("  ok  ", name); }
  catch (e) { console.log("  FAIL", name, "\n", e); process.exitCode = 1; }
}

console.log("Сценарии");

await test("подписка на отсутствующую книгу, владелец узнаёт о запросе", async () => {
  const e = env();
  assert.equal((await hook(e, msg(555, "/start n_rare-book"))).status, 200);
  assert.match(last(555), /Готово! Сообщим/);
  assert.ok(e.SUBS.m.has("s:rare-book:555") && e.SUBS.m.has("u:555:rare-book"));
  assert.match(last(100), /Новый запрос.*Книга rare-book[\s\S]*Ждут: 1/);
});

await test("книга в наличии — подписка на следующее поступление, цена и кнопка сразу", async () => {
  const e = env();
  await hook(e, msg(555, "/start n_in-book"));
  assert.match(last(555), /следующем поступлении[\s\S]*есть в наличии, цена 1\s350 ₽/);
  assert.equal(to(555).at(-1).reply_markup.inline_keyboard[0][0].url, "https://site.test/book/in-book/");
  assert.ok(e.SUBS.m.has("s:in-book:555"));
  assert.equal(e.SUBS.meta.get("s:in-book:555").b, 5);
  assert.match(last(100), /о следующем поступлении/);
});

await test("следующее поступление: продажи не будят, новая партия — одно сообщение", async () => {
  const e = env();
  await hook(e, msg(31, "/start n_in-book"));     // subscribed at 5 copies
  sent = [];
  await cron(e);
  assert.equal(to(31).length, 0, "nothing arrived");
  stock.books[1].stock = 2;                        // three sold
  await cron(e);
  assert.equal(to(31).length, 0, "a sale is not an arrival");
  assert.equal(e.SUBS.meta.get("s:in-book:31").b, 2, "baseline follows the sales down");
  await cron(e);                                   // stock did not move: the book is skipped
  stock.books[1].stock = 4;                        // a new delivery
  await cron(e);
  assert.equal(to(31).length, 1);
  assert.match(last(31), /Новое поступление[\s\S]*Книга in-book/);
  assert.equal(e.SUBS.m.has("s:in-book:31"), false);
  sent = [];
  stock.books[1].stock = 9;
  await cron(e);
  assert.equal(to(31).length, 0, "only once");
});

await test("распродали до нуля, потом пришло — подписчик «в наличии» тоже получает", async () => {
  const e = env();
  await hook(e, msg(32, "/start n_in-book"));
  stock.books[1].stock = 0;
  await cron(e);
  sent = [];
  stock.books[1].stock = 1;
  await cron(e);
  assert.equal(to(32).length, 1);
});

await test("поступление: всем подписчикам ровно одно сообщение с ценой, владельцу отчёт", async () => {
  const e = env();
  for (const c of [1, 2, 3]) await hook(e, msg(c, "/start n_rare-book"));
  await hook(e, msg(4, "/start n_other"));
  stock.books[0].stock = 2;                        // owner set the stock in the admin, site rebuilt
  sent = [];
  await cron(e);
  for (const c of [1, 2, 3]) {
    assert.equal(to(c).length, 1);
    assert.match(last(c), /Книга появилась в наличии[\s\S]*Цена: <b>1\s350 ₽<\/b>[\s\S]*Осталось 2 шт/);
  }
  assert.equal(to(4).length, 0, "other book is still out of stock");
  assert.match(last(100), /поступила.*получили: 3/);
  sent = [];
  await worker.scheduled({}, e, ctx);              // next run: no repeats
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(to(1).length, 0);
  assert.deepEqual(JSON.parse(e.SUBS.m.get("waiting")), ["other"]);
});

await test("заблокировавший бота пользователь удаляется целиком", async () => {
  const e = env();
  await hook(e, msg(7, "/start n_rare-book"));
  await hook(e, msg(7, "/start n_other"));
  blocked.add("7");
  stock.books[0].stock = 1;
  await (await worker.fetch(new Request(`https://bot.test/check?key=${e.WEBHOOK_SECRET}`), e, ctx)).json();
  assert.equal([...e.SUBS.m.keys()].filter((k) => k.includes(":7")).length, 0);
});

await test("временная ошибка Telegram (429) — подписка остаётся до следующей проверки", async () => {
  const e = env();
  await hook(e, msg(8, "/start n_rare-book"));
  flaky.add("8");
  stock.books[0].stock = 1;
  await worker.fetch(new Request(`https://bot.test/check?key=${e.WEBHOOK_SECRET}`), e, ctx);
  assert.ok(e.SUBS.m.has("s:rare-book:8"));
  flaky.clear(); sent = [];
  await worker.fetch(new Request(`https://bot.test/check?key=${e.WEBHOOK_SECRET}`), e, ctx);
  assert.equal(to(8).length, 1);
  assert.equal(e.SUBS.m.has("s:rare-book:8"), false);
});

await test("/list и отписка кнопкой, /stop", async () => {
  const e = env();
  await hook(e, msg(9, "/start n_rare-book"));
  await hook(e, msg(9, "/start n_other"));
  await hook(e, msg(9, "/list"));
  assert.equal(to(9).at(-1).reply_markup.inline_keyboard.length, 2);
  await hook(e, { update_id: 2, callback_query: { id: "q", data: "x:other", from: { id: 9 }, message: { message_id: 5, chat: { id: 9 } } } });
  assert.equal(e.SUBS.m.has("s:other:9"), false);
  await hook(e, msg(9, "/stop"));
  assert.equal([...e.SUBS.m.keys()].filter((k) => k.startsWith("u:9:")).length, 0);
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

console.log("\nАтаки");

await test("поддельный запрос без секрета или с чужим секретом — 401, бот молчит", async () => {
  const e = env();
  assert.equal((await hook(e, msg(1, "/start n_rare-book"), null)).status, 401);
  assert.equal((await hook(e, msg(1, "/start n_rare-book"), "guess")).status, 401);
  assert.equal((await hook(e, msg(1, "/start n_rare-book"), e.WEBHOOK_SECRET + "x")).status, 401);
  assert.equal(sent.length, 0);
  assert.equal(e.SUBS.m.size, 0);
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
  const r = await hook(e, JSON.stringify({ x: "a".repeat(70_000) }));
  assert.equal(r.status, 413);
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
  assert.equal([...e.SUBS.m.keys()].length, 0, "nothing stored");
  assert.ok(to(13).every((m) => /Не нашли/.test(m.text)));
});

await test("подделка callback: чужая команда, мусор", async () => {
  const e = env();
  await hook(e, msg(14, "/start n_rare-book"));
  await hook(e, { callback_query: { id: "q", data: "x:../u:14", from: { id: 14 }, message: { message_id: 1, chat: { id: 14 } } } });
  await hook(e, { callback_query: { id: "q", data: "stats", from: { id: 14 }, message: { message_id: 1, chat: { id: 14 } } } });
  assert.ok(e.SUBS.m.has("s:rare-book:14"));
});

await test("команды владельца недоступны остальным", async () => {
  const e = env();
  await hook(e, msg(15, "/start n_rare-book"));
  sent = [];
  for (const c of ["/stats", "/check", "/demo", "/STATS", "/stats@khasbook_bot"]) await hook(e, msg(16, c));
  assert.ok(to(16).every((m) => /Я сообщаю о поступлении/.test(m.text) && !/Для владельца/.test(m.text)));
  assert.equal(to(100).length, 0);
});

await test("групповые чаты и каналы игнорируются", async () => {
  const e = env();
  await hook(e, msg(-100123, "/start n_rare-book", "group"));
  await hook(e, msg(-100123, "/start n_rare-book", "supergroup"));
  assert.equal(sent.length, 0);
  assert.equal(e.SUBS.m.size, 0);
});

await test("лимит подписок на одного пользователя (флуд KV)", async () => {
  const e = env();
  stock.books = Array.from({ length: 40 }, (_, i) => book(`b${i}`, 0));
  for (let i = 0; i < 40; i++) await hook(e, msg(17, `/start n_b${i}`));
  assert.equal([...e.SUBS.m.keys()].filter((k) => k.startsWith("u:17:")).length, 30);
  assert.match(last(17), /максимум/);
});

await test("HTML-инъекция в названии книги экранируется", async () => {
  const e = env();
  stock.books[0].title = `<a href="https://evil.test">Скидка</a> & </b>`;
  await hook(e, msg(18, "/start n_rare-book"));
  assert.ok(!last(18).includes("<a href"), last(18));
  assert.match(last(18), /&lt;a href=&quot;|&lt;a href="/);
});

await test("подменённый stock.json: мусорные записи отбрасываются, ссылки только на свой сайт", async () => {
  const e = env();
  await hook(e, msg(19, "/start n_rare-book"));
  stock = { site: "https://evil.test", books: [null, { slug: "../x", stock: 5 }, { slug: "rare-book", title: { x: 1 }, price: "free", stock: "5" }, book("rare-book", 3, { price: -10 })] };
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

console.log(`\n${passed} passed${process.exitCode ? ", есть ошибки" : ""}`);
