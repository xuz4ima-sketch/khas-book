/**
 * KHAS BOOK notification bot — a Cloudflare Worker (free plan, nothing to maintain).
 *
 *  • A buyer taps "Сообщить о поступлении" on the site → t.me/<bot>?start=n_<slug> → subscribed.
 *  • Every 10 minutes (cron) the worker reads <SITE_URL>/stock.json. When a book someone waits for
 *    arrives, each subscriber gets a message with the price and an order button, once.
 *  • A book can be waited for while it is in stock too ("next arrival"): every subscription keeps a
 *    baseline, the stock it was made at (lowered as copies sell). An arrival is stock above it,
 *    so an out-of-stock wait (baseline 0) fires on the first copy, a restock wait on the next delivery.
 *  • The owner (OWNER_CHAT_ID) is told about new requests and sent notifications, and has
 *    /stats, /check and /demo.
 *
 * Storage: Workers KV, binding SUBS.
 *   s:<slug>:<chat>  subscription (listed per book when its stock changes); metadata { t, b }, b = baseline
 *   u:<chat>:<slug>  the same, indexed per user (for /list, /stop, the per-user cap)
 *   waiting          JSON array of slugs that have subscribers (one read per cron run instead of a list per book)
 *   seen             JSON { slug: stock } as of the last run: a book is looked at only when its stock moved
 *
 * Secrets (wrangler secret put): BOT_TOKEN, WEBHOOK_SECRET, OWNER_CHAT_ID (optional).  Var: SITE_URL.
 */

const MAX_SUBS_PER_USER = 30;
const MAX_BODY = 64 * 1024;
const SLUG_RE = /^[a-z0-9-]{1,80}$/;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/telegram") {
      // only Telegram knows the secret: it sends it in this header with every update
      if (!safeEqual(request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "", env.WEBHOOK_SECRET ?? "")) {
        return new Response("unauthorized", { status: 401 });
      }
      const len = Number(request.headers.get("Content-Length") ?? 0);
      if (len > MAX_BODY) return new Response("too large", { status: 413 });
      const raw = await request.text();
      if (raw.length > MAX_BODY) return new Response("too large", { status: 413 });
      let update;
      try { update = JSON.parse(raw); } catch { return new Response("ok"); }
      try { await handleUpdate(update, env); } catch (e) { console.error("update failed", e?.stack || e); }
      return new Response("ok"); // always 200, or Telegram keeps re-sending the same update
    }

    // one-time setup and a manual "check now", both guarded by the webhook secret
    if (request.method === "GET" && (url.pathname === "/setup" || url.pathname === "/check")) {
      if (!env.WEBHOOK_SECRET || !safeEqual(url.searchParams.get("key") ?? "", env.WEBHOOK_SECRET)) {
        return new Response("not found", { status: 404 });
      }
      const result = url.pathname === "/setup" ? await setup(env, url.origin) : await checkStock(env);
      return Response.json(result);
    }

    if (url.pathname === "/") return new Response("KHAS BOOK bot");
    return new Response("not found", { status: 404 });
  },

  async scheduled(_event, env, ctx) {
    ctx.waitUntil(checkStock(env));
  },
};

/* ───────────────────────── updates ───────────────────────── */

export async function handleUpdate(update, env) {
  if (update.callback_query) return handleCallback(update.callback_query, env);
  const msg = update.message;
  if (!msg || typeof msg.text !== "string" || !msg.chat) return;
  if (msg.chat.type !== "private") return; // the bot is not for groups: ignore, do not reply
  const chat = String(msg.chat.id);
  if (!/^\d{1,20}$/.test(chat)) return;
  const text = msg.text.trim().slice(0, 200);
  const [cmdRaw, arg = ""] = text.split(/\s+/, 2);
  const cmd = cmdRaw.toLowerCase().replace(/@.*$/, ""); // /start@khasbook_bot
  const owner = isOwner(env, chat);

  if (cmd === "/start") {
    if (arg.startsWith("n_")) return subscribe(env, chat, arg.slice(2));
    return send(env, chat, welcomeText(), { reply_markup: siteButton(env, "Открыть каталог", "/catalog/") });
  }
  if (cmd === "/list") return listSubs(env, chat);
  if (cmd === "/stop") return stopAll(env, chat);
  if (cmd === "/help") return send(env, chat, helpText(owner));
  if (owner && cmd === "/stats") return stats(env, chat);
  if (owner && cmd === "/check") {
    const r = await checkStock(env);
    return send(env, chat, r.ok ? `Проверка остатков: разослано ${r.sent} ${plural(r.sent, "уведомление", "уведомления", "уведомлений")}.` : `Не удалось прочитать остатки: ${esc(r.error)}`);
  }
  if (owner && cmd === "/demo") return demo(env, chat);
  return send(env, chat, helpText(owner));
}

async function handleCallback(q, env) {
  const chat = String(q.message?.chat?.id ?? q.from?.id ?? "");
  const data = typeof q.data === "string" ? q.data : "";
  const m = /^x:([a-z0-9-]{1,60})$/.exec(data);
  if (!/^\d{1,20}$/.test(chat) || !m) return tg(env, "answerCallbackQuery", { callback_query_id: q.id });
  await removeSub(env, chat, m[1]);
  await tg(env, "answerCallbackQuery", { callback_query_id: q.id, text: "Отписались" });
  return listSubs(env, chat, q.message?.message_id);
}

/* ───────────────────────── subscriptions ───────────────────────── */

async function subscribe(env, chat, slug) {
  if (!SLUG_RE.test(slug)) return send(env, chat, "Не нашли такую книгу. Откройте её страницу на сайте и нажмите «Сообщить о поступлении» ещё раз.");
  const catalog = await loadStock(env);
  if (!catalog.ok) return send(env, chat, "Сайт сейчас недоступен, попробуйте через пару минут.");
  const book = catalog.books.get(slug);
  if (!book) return send(env, chat, "Не нашли такую книгу. Возможно, её убрали из каталога.");

  const restock = book.stock > 0;
  const mine = await listAll(env, `u:${chat}:`);
  const already = mine.includes(`u:${chat}:${slug}`);
  if (!already && mine.length >= MAX_SUBS_PER_USER) {
    return send(env, chat, `У вас уже ${MAX_SUBS_PER_USER} подписок — это максимум. Посмотрите список: /list`);
  }
  if (!already) {
    const meta = { metadata: { t: Date.now(), b: Math.max(0, book.stock) } };
    await env.SUBS.put(`s:${slug}:${chat}`, "1", meta);
    await env.SUBS.put(`u:${chat}:${slug}`, "1", meta);
    await addWaiting(env, slug);
  }

  const head = `<b>«${esc(book.title)}»</b>${book.author ? `\n${esc(book.author)}` : ""}`;
  const foot = "\n\nВаши подписки: /list · отписаться от всех: /stop";
  if (restock) {
    await send(env, chat,
      `Готово! Сообщим о следующем поступлении\n${head}\n\nСейчас книга есть в наличии${book.price != null ? `, цена ${rub(book.price)}` : ""}.${foot}`,
      { reply_markup: siteButton(env, "Заказать сейчас", `/book/${slug}/`) });
  } else {
    await send(env, chat, `Готово! Сообщим, как только появится\n${head}${foot}`);
  }

  if (!already && env.OWNER_CHAT_ID && !isOwner(env, chat)) {
    const waiting = (await listAll(env, `s:${slug}:`)).length;
    await send(env, env.OWNER_CHAT_ID, `Новый запрос${restock ? " о следующем поступлении" : ""} на книгу <b>«${esc(book.title)}»</b>\nЖдут: ${waiting} ${plural(waiting, "человек", "человека", "человек")}`);
  }
}

async function removeSub(env, chat, slug) {
  await env.SUBS.delete(`s:${slug}:${chat}`);
  await env.SUBS.delete(`u:${chat}:${slug}`);
}

async function listSubs(env, chat, editMessageId) {
  const keys = (await listAll(env, `u:${chat}:`)).map((k) => k.split(":")[2]);
  const catalog = await loadStock(env);
  const title = (s) => (catalog.ok && catalog.books.get(s)?.title) || s;
  const text = keys.length
    ? `Вы ждёте ${keys.length} ${plural(keys.length, "книгу", "книги", "книг")}. Нажмите на книгу, чтобы отписаться:`
    : "Подписок нет. Нажмите «Сообщить о поступлении» на странице книги на сайте.";
  const reply_markup = { inline_keyboard: keys.map((s) => [{ text: `✕ ${title(s)}`.slice(0, 60), callback_data: `x:${s}`.slice(0, 64) }]) };
  if (editMessageId) return tg(env, "editMessageText", { chat_id: chat, message_id: editMessageId, text, reply_markup });
  return send(env, chat, text, { reply_markup });
}

async function stopAll(env, chat) {
  const keys = await listAll(env, `u:${chat}:`);
  for (const k of keys) await removeSub(env, chat, k.split(":")[2]);
  return send(env, chat, keys.length ? "Отписали от всех уведомлений. Больше писать не будем." : "Подписок не было.");
}

async function readWaiting(env) {
  try { const v = JSON.parse((await env.SUBS.get("waiting")) || "[]"); return Array.isArray(v) ? v.filter((s) => SLUG_RE.test(s)) : []; }
  catch { return []; }
}
async function addWaiting(env, slug) {
  const w = await readWaiting(env);
  if (!w.includes(slug)) await env.SUBS.put("waiting", JSON.stringify([...w, slug]));
  // forget the last seen stock, so the next run looks at this book's subscriptions at least once
  const seen = await readSeen(env);
  if (slug in seen) { delete seen[slug]; await env.SUBS.put("seen", JSON.stringify(seen)); }
}

/* ───────────────────────── stock check ───────────────────────── */

export async function checkStock(env) {
  const catalog = await loadStock(env, true);
  if (!catalog.ok) return { ok: false, error: catalog.error, sent: 0 };
  const waiting = await readWaiting(env);
  const seen = await readSeen(env);
  const nextSeen = {};
  let sent = 0;
  const stillWaiting = [];

  for (const slug of waiting) {
    const book = catalog.books.get(slug);
    if (!book) { stillWaiting.push(slug); continue; }
    nextSeen[slug] = book.stock;
    if (seen[slug] === book.stock) { stillWaiting.push(slug); continue; } // nothing moved: no KV reads

    let n = 0, left = 0, retry = false;
    for (const { name: key, metadata } of await listAll(env, `s:${slug}:`, true)) {
      const chat = key.split(":")[2];
      const base = baseOf(metadata);
      if (book.stock <= base) {
        // copies were sold: the next arrival is counted from what is left
        if (book.stock < base) await env.SUBS.put(key, "1", { metadata: { ...metadata, b: Math.max(0, book.stock) } });
        left++;
        continue;
      }
      const r = await send(env, chat, arrivalText(book, base > 0), { reply_markup: siteButton(env, "Заказать", `/book/${slug}/`) });
      if (r.ok) { n++; await removeSub(env, chat, slug); }                // one notification per subscription
      else if (r.error_code === 403) await forgetUser(env, chat);         // blocked the bot: drop all their subscriptions
      else if (r.error_code === 400) await removeSub(env, chat, slug);    // chat gone: nothing to retry
      else { retry = true; left++; }                                      // 429 / network: keep it for the next run
    }
    if (retry) delete nextSeen[slug];                                     // look at this book again next run
    if (left) stillWaiting.push(slug);
    sent += n;
    if (n && env.OWNER_CHAT_ID) {
      await send(env, env.OWNER_CHAT_ID, `Книга <b>«${esc(book.title)}»</b> поступила. Уведомление получили: ${n} ${plural(n, "человек", "человека", "человек")}.`);
    }
  }
  if (stillWaiting.length !== waiting.length) await env.SUBS.put("waiting", JSON.stringify(stillWaiting));
  for (const s of Object.keys(nextSeen)) if (!stillWaiting.includes(s)) delete nextSeen[s];
  if (JSON.stringify(nextSeen) !== JSON.stringify(seen)) await env.SUBS.put("seen", JSON.stringify(nextSeen));
  return { ok: true, sent };
}

/** The stock a subscription was made at (0 for an out-of-stock wait and for old subscriptions). */
const baseOf = (meta) => (meta && Number.isInteger(meta.b) && meta.b > 0 ? meta.b : 0);

async function readSeen(env) {
  try {
    const v = JSON.parse((await env.SUBS.get("seen")) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

async function forgetUser(env, chat) {
  for (const k of await listAll(env, `u:${chat}:`)) await removeSub(env, chat, k.split(":")[2]);
}

/** Reads <SITE_URL>/stock.json and keeps only well-formed entries: the file is input, not trusted code. */
export async function loadStock(env, fresh = false) {
  try {
    const site = siteUrl(env);
    const res = await fetch(`${site}/stock.json${fresh ? `?t=${Date.now()}` : ""}`, {
      headers: { Accept: "application/json" },
      cf: fresh ? { cacheTtl: 0 } : { cacheTtl: 60, cacheEverything: true },
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const text = await res.text();
    if (text.length > 2_000_000) return { ok: false, error: "stock.json is too large" };
    const data = JSON.parse(text);
    const books = new Map();
    for (const b of Array.isArray(data?.books) ? data.books : []) {
      if (!b || typeof b.slug !== "string" || !SLUG_RE.test(b.slug)) continue;
      books.set(b.slug, {
        slug: b.slug,
        title: String(b.title ?? b.slug).slice(0, 200),
        author: typeof b.author === "string" ? b.author.slice(0, 200) : "",
        price: Number.isFinite(b.price) && b.price >= 0 ? b.price : null,
        stock: Number.isInteger(b.stock) ? b.stock : 0,
      });
    }
    return { ok: true, books };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  }
}

/* ───────────────────────── owner tools ───────────────────────── */

async function stats(env, chat) {
  const counts = new Map();
  for (const k of await listAll(env, "s:")) { const s = k.split(":")[1]; counts.set(s, (counts.get(s) ?? 0) + 1); }
  if (!counts.size) return send(env, chat, "Сейчас никто не ждёт поступлений.");
  const catalog = await loadStock(env);
  const rows = [...counts].sort((a, b) => b[1] - a[1]).map(([s, n]) => `${n} — ${esc((catalog.ok && catalog.books.get(s)?.title) || s)}`);
  return send(env, chat, `<b>Ждут поступления</b>\n${rows.join("\n")}`);
}

async function demo(env, chat) {
  const catalog = await loadStock(env);
  const book = catalog.ok && [...catalog.books.values()].find((b) => b.stock > 0 && b.price != null);
  if (!book) return send(env, chat, "Нет книги в наличии для примера.");
  await send(env, chat, "Так выглядит уведомление, которое получит подписчик:");
  return send(env, chat, arrivalText(book), { reply_markup: siteButton(env, "Заказать", `/book/${book.slug}/`) });
}

async function setup(env, origin) {
  const webhook = await tg(env, "setWebhook", {
    url: `${origin}/telegram`,
    secret_token: env.WEBHOOK_SECRET,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: true,
    max_connections: 10,
  });
  const commands = await tg(env, "setMyCommands", {
    commands: [
      { command: "list", description: "Мои подписки" },
      { command: "stop", description: "Отписаться от всех" },
      { command: "help", description: "Как это работает" },
    ],
  });
  const description = await tg(env, "setMyDescription", {
    description: "Бот магазина KHAS BOOK. Сообщит, когда нужная книга появится в наличии. Нажмите «Сообщить о поступлении» на странице книги на сайте.",
  });
  return { webhook: webhook.ok, commands: commands.ok, description: description.ok, error: webhook.description };
}

/* ───────────────────────── texts ───────────────────────── */

const welcomeText = () =>
  "Ассаляму алейкум! Это бот книжного магазина <b>KHAS BOOK</b>.\n\n" +
  "Если нужной книги нет в наличии, нажмите на её странице на сайте «Сообщить о поступлении» — " +
  "и как только книга появится, я пришлю сообщение с ценой. Если книга есть, можно ждать следующую партию: " +
  "кнопка «Сообщить о следующем поступлении».\n\nМои подписки: /list";

const helpText = (owner) =>
  "Я сообщаю о поступлении книг магазина KHAS BOOK.\n\n" +
  "Чтобы подписаться, откройте книгу на сайте и нажмите «Сообщить о поступлении».\n\n" +
  "/list — ваши подписки\n/stop — отписаться от всех" +
  (owner ? "\n\n<b>Для владельца</b>\n/stats — кто чего ждёт\n/check — проверить остатки сейчас\n/demo — пример уведомления" : "");

function arrivalText(book, restock = false) {
  const lines = [restock ? "<b>Новое поступление</b>" : "<b>Книга появилась в наличии</b>", "", `<b>«${esc(book.title)}»</b>`];
  if (book.author) lines.push(esc(book.author));
  lines.push("", book.price != null ? `Цена: <b>${rub(book.price)}</b>` : "Цена: по запросу");
  if (book.stock <= 3) lines.push(`Осталось ${book.stock} шт. — успейте заказать`);
  lines.push("", "Вы получили это сообщение, потому что просили сообщить о поступлении. Отписаться: /stop");
  return lines.join("\n");
}

/* ───────────────────────── helpers ───────────────────────── */

/** KV lists come in pages: always read all of them. withMeta: { name, metadata } instead of names. */
async function listAll(env, prefix, withMeta = false) {
  const names = [];
  let cursor;
  do {
    const page = await env.SUBS.list({ prefix, cursor });
    for (const k of page.keys) names.push(withMeta ? { name: k.name, metadata: k.metadata } : k.name);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return names;
}

const siteUrl = (env) => String(env.SITE_URL || "").replace(/\/+$/, "");
const siteButton = (env, text, path) => ({ inline_keyboard: [[{ text, url: `${siteUrl(env)}${path}` }]] });
const isOwner = (env, chat) => !!env.OWNER_CHAT_ID && String(env.OWNER_CHAT_ID) === chat;

export const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const rub = (n) => `${new Intl.NumberFormat("ru-RU").format(n)} ₽`;
function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}

/** Constant-time comparison, so the secret cannot be guessed byte by byte from response timing. */
function safeEqual(a, b) {
  if (!a || !b) return false;
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

function send(env, chat, text, extra = {}) {
  return tg(env, "sendMessage", { chat_id: chat, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extra });
}

async function tg(env, method, body) {
  try {
    const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return await res.json();
  } catch (e) {
    return { ok: false, description: String(e?.message || e) };
  }
}
