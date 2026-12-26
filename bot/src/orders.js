/**
 * Orders. The cart sends the order here first: the Worker prices it by the catalog, stores it in D1 and
 * sends the owner a card in Telegram with buttons. Then the site opens WhatsApp with a short message
 * written in the customer's voice, so the conversation goes on there.
 *
 * Statuses: new → confirmed → shipped, or cancelled from new / confirmed.
 * Confirming takes the copies off stock (a commit to content/books.json), cancelling puts them back.
 */
import {
  ORDER_NUMBER_RE, cleanCustomer, orderNumber, sanitizeLines, totals, validateCustomer,
} from "../../src/lib/order.ts";
import { UserError, esc, rub, books as nBooks, randomToken, safeEqual, sha256, waDigits, CHAT_RE } from "./util.js";
import { send, edit } from "./telegram.js";
import { loadBooks } from "./catalog.js";
import { githubReady, updateJson } from "./github.js";
import { enqueue, message } from "./outbox.js";

export const STATUS = { new: "новый", confirmed: "подтверждён", shipped: "отправлен", cancelled: "отменён", confirming: "подтверждается…", cancelling: "отменяется…" };
const MAX_BODY = 16 * 1024;

/* ───────────────────────── creating ───────────────────────── */

export async function createOrder(env, request) {
  const raw = await request.text();
  if (raw.length > MAX_BODY) return json({ error: "too_large" }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: "bad_json" }, 400); }
  if (!body || typeof body !== "object") return json({ error: "bad_json" }, 400);

  const ip = request.headers.get("CF-Connecting-IP") || "local";
  if (env.TURNSTILE_SECRET && !(await turnstileOk(env, body.turnstile, ip))) return json({ error: "captcha" }, 403);
  const ipKey = `ip:${(await sha256(`${env.WEBHOOK_SECRET}:${ip}`)).slice(0, 24)}`;
  if (!(await allow(env, ipKey, 6, 10 * 60_000)) || !(await allow(env, "all", 300, 86_400_000))) return json({ error: "rate" }, 429);

  const ctx = await loadBooks(env);
  if (!ctx.ok) return json({ error: "catalog" }, 503);
  const { lines, dropped } = sanitizeLines(body.items, [...ctx.books.values()]);
  if (!lines.length) return json({ error: "empty", dropped }, 409);

  const c = body.customer && typeof body.customer === "object" ? body.customer : {};
  const customerIn = { name: str(c.name), phone: str(c.phone), delivery: str(c.delivery), address: str(c.address), comment: str(c.comment) };
  const errors = validateCustomer(customerIn, ctx.deliveries);
  if (Object.keys(errors).length) return json({ error: "invalid", fields: errors }, 400);
  const cust = cleanCustomer(customerIn, ctx.deliveries);

  const { sum, count, unpriced } = totals(lines);
  const items = lines.map((l) => ({ slug: l.book.slug, title: l.book.title, author: l.book.author, price: l.book.price, qty: l.qty }));
  const clientSum = Number.isInteger(body.clientSum) && body.clientSum >= 0 ? body.clientSum : null;
  const token = randomToken(9);
  const t = Date.now();

  let number = "";
  for (let i = 0; i < 4 && !number; i++) {
    const n = orderNumber(new Date(t + 3 * 3600_000)); // the date part in Moscow time
    const r = await env.DB.prepare(
      `INSERT OR IGNORE INTO orders (number, token, status, created, updated, items, sum, count, unpriced, client_sum, delivery, delivery_label, name, phone, address, comment)
       VALUES (?, ?, 'new', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(n, token, t, t, JSON.stringify(items), sum, count, unpriced, clientSum, cust.delivery, cust.deliveryLabel, cust.name, cust.phone, cust.address, cust.comment).run();
    if (r.meta?.changes) number = n;
  }
  if (!number) return json({ error: "server" }, 500);

  const order = await getOrder(env, number);
  if (env.OWNER_CHAT_ID) {
    const card = ownerCard(order);
    const r = await send(env, env.OWNER_CHAT_ID, card.text, { reply_markup: card.reply_markup });
    if (r.ok && r.result?.message_id) await env.DB.prepare("UPDATE orders SET owner_msg = ? WHERE number = ?").bind(r.result.message_id, number).run();
    else await enqueue(env, [{ kind: "owner", body: message(env.OWNER_CHAT_ID, card.text, { reply_markup: card.reply_markup }) }]);
  }
  return json({ ok: true, number, token, items, sum, count, unpriced, dropped });
}

const str = (v) => (typeof v === "string" ? v.slice(0, 1000) : "");

async function turnstileOk(env, response, ip) {
  if (typeof response !== "string" || !response || response.length > 4096) return false;
  try {
    const form = new FormData();
    form.append("secret", env.TURNSTILE_SECRET);
    form.append("response", response);
    form.append("remoteip", ip);
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
    return (await r.json())?.success === true;
  } catch { return false; }
}

/** Fixed-window counter in D1: at most `max` hits per `windowMs`. */
export async function allow(env, key, max, windowMs) {
  const t = Date.now();
  const row = await env.DB.prepare(
    `INSERT INTO rate (key, n, reset) VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET n = CASE WHEN reset < ?3 THEN 1 ELSE n + 1 END, reset = CASE WHEN reset < ?3 THEN ?2 ELSE reset END
     RETURNING n`,
  ).bind(key, t + windowMs, t).first();
  return (row?.n ?? 1) <= max;
}

/* ───────────────────────── reading ───────────────────────── */

export async function getOrder(env, number) {
  if (!ORDER_NUMBER_RE.test(number ?? "")) return null;
  const row = await env.DB.prepare("SELECT * FROM orders WHERE number = ?").bind(number).first();
  return row ? parseRow(row) : null;
}

export async function listOrders(env, { status = "open", limit = 50 } = {}) {
  const where = status === "open" ? "status IN ('new','confirmed','confirming','cancelling')"
    : status === "all" ? "1=1"
    : STATUS[status] ? "status = ?1" : "1=0";
  const st = env.DB.prepare(`SELECT * FROM orders WHERE ${where} ORDER BY created DESC LIMIT ${Math.min(200, Math.max(1, limit | 0))}`);
  const { results = [] } = await (where.includes("?1") ? st.bind(status) : st).all();
  return results.map(parseRow);
}

function parseRow(row) {
  let items = [];
  try { items = JSON.parse(row.items); } catch { /* keep empty */ }
  return { ...row, items };
}

/** What the admin panel gets: no token. */
export const publicOrder = (o) => {
  const { token: _t, owner_msg: _m, ...rest } = o;
  return { ...rest, customer_linked: !!o.customer_chat, customer_chat: undefined };
};

/* ───────────────────────── the owner's card ───────────────────────── */

const when = (t) => new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(t)) + " МСК";

export function ownerCard(o, note = "") {
  const lines = [`<b>Заказ ${o.number}</b>`, `Статус: <b>${STATUS[o.status] ?? o.status}</b> · ${when(o.created)}`, ""];
  o.items.forEach((it, i) => {
    lines.push(`${i + 1}. «${esc(it.title)}»${it.author ? ` — ${esc(it.author)}` : ""}`);
    lines.push(`    ${it.price == null ? `${it.qty} шт., цена по запросу` : `${it.qty} × ${rub(it.price)}${it.qty > 1 ? ` = ${rub(it.price * it.qty)}` : ""}`}`);
  });
  lines.push(`<b>Итого: ${rub(o.sum)}</b>${o.unpriced ? ` + ${o.unpriced} шт. по запросу` : ""} · ${nBooks(o.count)}`);
  if (o.client_sum != null && o.client_sum !== o.sum) lines.push(`Покупателю на сайте показали ${rub(o.client_sum)}: цены пересчитаны по каталогу.`);
  lines.push("", `<b>Доставка:</b> ${esc(o.delivery_label)}`);
  if (o.name || o.phone) lines.push(`<b>Получатель:</b> ${esc(o.name ?? "")}, ${esc(o.phone ?? "")}`);
  if (o.address) lines.push(esc(o.address));
  if (o.comment) lines.push("", `<b>Комментарий:</b> ${esc(o.comment)}`);
  if (o.track) lines.push("", `<b>Трек-номер:</b> <code>${esc(o.track)}</code>`);
  if (o.customer_chat) lines.push("", "Покупатель следит за заказом в Telegram: статусы уходят ему сами.");
  if (note) lines.push("", note);

  const kb = [];
  if (o.status === "new") kb.push([{ text: "Подтвердить", callback_data: `o:c:${o.number}` }, { text: "Отменить", callback_data: `o:x:${o.number}` }]);
  if (o.status === "confirmed") kb.push([{ text: "Отправлен", callback_data: `o:s:${o.number}` }, { text: "Отменить", callback_data: `o:x:${o.number}` }]);
  const wa = waDigits(o.phone);
  if (wa.length >= 10) {
    const hello = `Ассаляму алейкум! Пишем по вашему заказу ${o.number} с сайта KHAS BOOK.`;
    kb.push([{ text: "Написать в WhatsApp", url: `https://wa.me/${wa}?text=${encodeURIComponent(hello)}` }]);
  }
  return { text: lines.join("\n"), reply_markup: { inline_keyboard: kb } };
}

/** Re-draw the owner's card after a change (from the bot or the admin panel). */
export async function refreshCard(env, o, note = "") {
  if (!o?.owner_msg || !env.OWNER_CHAT_ID) return;
  const card = ownerCard(o, note);
  await edit(env, env.OWNER_CHAT_ID, o.owner_msg, card.text, { reply_markup: card.reply_markup });
}

/* ───────────────────────── changing ───────────────────────── */

/** Take a status from `from` to `to` only if no one else did it first (a double tap, the bot and the admin at once). */
async function claim(env, number, from, to) {
  const row = await env.DB.prepare(
    `UPDATE orders SET status = ?, updated = ? WHERE number = ? AND status IN (${from.map(() => "?").join(",")}) RETURNING *`,
  ).bind(to, Date.now(), number, ...from).first();
  return row ? parseRow(row) : null;
}
const setStatus = (env, number, status, extra = {}) => {
  const cols = Object.keys(extra);
  return env.DB.prepare(`UPDATE orders SET status = ?, updated = ?${cols.map((c) => `, ${c} = ?`).join("")} WHERE number = ? RETURNING *`)
    .bind(status, Date.now(), ...cols.map((c) => extra[c]), number).first().then((r) => (r ? parseRow(r) : null));
};

/** Stock change for an order's books: sign -1 takes copies, +1 returns them. */
function moveStock(env, o, sign, force) {
  return updateJson(env, "content/books.json", `Заказ ${o.number}: ${sign < 0 ? "списание" : "возврат"} остатков`, (list) => {
    if (!Array.isArray(list)) throw new Error("books.json is not a list");
    const short = [];
    for (const it of o.items) {
      const b = list.find((x) => x && x.slug === it.slug);
      if (!b) continue; // removed from the catalog meanwhile: nothing to count
      const stock = Number.isInteger(b.stock) ? b.stock : 0;
      if (sign < 0 && stock < it.qty) short.push(`«${it.title}»: заказано ${it.qty}, в наличии ${stock}`);
      b.stock = Math.max(0, stock + sign * it.qty);
    }
    if (short.length && !force) throw new UserError(`SHORT:${short.join("\n")}`);
    return { short };
  });
}

/**
 * The one place where an order changes. action: confirm | ship | cancel. opts: { force, track }.
 * Returns { ok, order, error?, short? } and tells the customer (if they linked Telegram).
 */
export async function orderAction(env, number, action, opts = {}) {
  let o = await getOrder(env, number);
  if (!o) return { ok: false, error: "Заказ не найден" };

  if (action === "confirm") {
    const c = await claim(env, number, ["new"], "confirming");
    if (!c) return { ok: false, order: o, error: `Заказ уже ${STATUS[o.status]}` };
    let taken = 0, note = "";
    if (githubReady(env)) {
      const r = await moveStock(env, c, -1, !!opts.force);
      if (!r.ok) {
        o = await setStatus(env, number, "new");
        if (r.error?.startsWith("SHORT:")) return { ok: false, order: o, short: r.error.slice(6), error: "Не хватает книг" };
        return { ok: false, order: o, error: `Остатки не изменены: ${r.error}` };
      }
      taken = 1;
    } else note = "Остатки на сайте не изменены: GitHub не подключён.";
    o = await setStatus(env, number, "confirmed", { stock_taken: taken });
    await tellCustomer(env, o, `Заказ <b>${o.number}</b> подтверждён.\n\nМенеджер напишет вам в WhatsApp стоимость доставки и реквизиты для оплаты по СБП.`);
    return { ok: true, order: o, note };
  }

  if (action === "ship") {
    const track = typeof opts.track === "string" ? opts.track.trim().slice(0, 64) : "";
    if (track && !/^[\p{L}\p{N} ._/-]{3,64}$/u.test(track)) return { ok: false, order: o, error: "Трек-номер: только буквы, цифры, пробел и - . /" };
    const c = await claim(env, number, ["confirmed"], "shipped");
    if (!c) return { ok: false, order: o, error: o.status === "new" ? "Сначала подтвердите заказ" : `Заказ уже ${STATUS[o.status]}` };
    o = await setStatus(env, number, "shipped", { track: track || null });
    await tellCustomer(env, o, [`Заказ <b>${o.number}</b> отправлен.`, "", `Доставка: ${esc(o.delivery_label)}`, ...(track ? [`Трек-номер: <code>${esc(track)}</code>`] : [])].join("\n"));
    return { ok: true, order: o };
  }

  if (action === "cancel") {
    const c = await claim(env, number, ["new", "confirmed"], "cancelling");
    if (!c) return { ok: false, order: o, error: `Заказ уже ${STATUS[o.status]}` };
    if (c.stock_taken) {
      const r = await moveStock(env, c, +1, true);
      if (!r.ok) {
        o = await setStatus(env, number, "confirmed");
        return { ok: false, order: o, error: `Не удалось вернуть остатки: ${r.error}` };
      }
    }
    o = await setStatus(env, number, "cancelled", { stock_taken: 0 });
    await tellCustomer(env, o, `Заказ <b>${o.number}</b> отменён.\n\nЕсли это ошибка, напишите нам в WhatsApp — поможем.`);
    return { ok: true, order: o };
  }
  return { ok: false, order: o, error: "Неизвестное действие" };
}

async function tellCustomer(env, o, text) {
  if (!o?.customer_chat || !CHAT_RE.test(o.customer_chat)) return;
  await enqueue(env, [{ kind: "customer", body: message(o.customer_chat, text) }]);
}

/* ───────────────────────── the customer's side ───────────────────────── */

/** /start o_<number>_<token>: the customer asks to get the order's statuses here. */
export async function linkCustomer(env, chat, arg) {
  const m = /^o_(KB-\d{4}-[2-9A-HJKMNP-Z]{4})_([\w-]{8,32})$/.exec(arg);
  const o = m && (await getOrder(env, m[1]));
  if (!o || !safeEqual(o.token, m[2]) || o.anonymized) {
    return send(env, chat, "Не нашли такой заказ. Откройте ссылку со страницы заказа на сайте ещё раз.");
  }
  if (o.customer_chat && o.customer_chat !== chat) {
    return send(env, chat, "К этому заказу уже подключён другой аккаунт Telegram.");
  }
  await env.DB.prepare("UPDATE orders SET customer_chat = ? WHERE number = ?").bind(chat, o.number).run();
  const now = { new: "ждёт подтверждения менеджера", confirmed: "подтверждён, менеджер пишет вам в WhatsApp", shipped: "отправлен", cancelled: "отменён" }[o.status] ?? STATUS[o.status];
  await send(env, chat, `Заказ <b>${o.number}</b> подключён. Сюда придут сообщения, когда его подтвердят и отправят.\n\nСейчас: ${now}.`);
  await refreshCard(env, { ...o, customer_chat: chat });
}

/* ───────────────────────── upkeep ───────────────────────── */

/** Personal data lives a year: then the order keeps only its books and sum (for the sales summary). */
export async function anonymizeOld(env, ageMs = 365 * 86_400_000) {
  const r = await env.DB.prepare(
    "UPDATE orders SET name = NULL, phone = NULL, address = NULL, comment = NULL, customer_chat = NULL, track = NULL, anonymized = 1 WHERE created < ? AND anonymized = 0",
  ).bind(Date.now() - ageMs).run();
  return r.meta?.changes ?? 0;
}

/** Sales for the admin summary. */
export async function salesSummary(env) {
  const t = Date.now();
  const sold = "status IN ('confirmed','shipped')";
  const q = (from) => env.DB.prepare(`SELECT COUNT(*) AS orders, COALESCE(SUM(sum), 0) AS revenue, COALESCE(SUM(count), 0) AS books FROM orders WHERE ${sold} AND created >= ?`).bind(from);
  const [week, month, open, recent] = await env.DB.batch([
    q(t - 7 * 86_400_000),
    q(t - 30 * 86_400_000),
    env.DB.prepare("SELECT status, COUNT(*) AS n FROM orders WHERE status IN ('new','confirmed') GROUP BY status"),
    env.DB.prepare(`SELECT items FROM orders WHERE ${sold} AND created >= ?`).bind(t - 90 * 86_400_000),
  ]);
  const top = new Map();
  for (const r of recent.results ?? []) {
    let items = [];
    try { items = JSON.parse(r.items); } catch { /* skip */ }
    for (const it of items) {
      const cur = top.get(it.slug) ?? { slug: it.slug, title: it.title, qty: 0 };
      cur.qty += it.qty;
      top.set(it.slug, cur);
    }
  }
  const openBy = Object.fromEntries((open.results ?? []).map((r) => [r.status, r.n]));
  return {
    week: week.results?.[0] ?? { orders: 0, revenue: 0, books: 0 },
    month: month.results?.[0] ?? { orders: 0, revenue: 0, books: 0 },
    open: { new: openBy.new ?? 0, confirmed: openBy.confirmed ?? 0 },
    top: [...top.values()].sort((a, b) => b.qty - a.qty).slice(0, 10),
  };
}

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...headers } });
