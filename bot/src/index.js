/**
 * KHAS BOOK bot — one Cloudflare Worker (free plan, nothing to maintain):
 *   POST /telegram        the bot's webhook (guarded by the webhook secret)
 *   POST /api/order       the cart sends an order (see orders.js)
 *   POST /api/want        «Ищу книгу» from the site (see wants.js)
 *   /api/admin/*          the admin page (see admin-api.js)
 *   GET  /setup, /check   one-time setup and a manual stock check (guarded by the webhook secret)
 *   cron every minute     the published stock: arrivals, «Ищу книгу», new-book offers; the outgoing queue,
 *                         the bot's batched edits, «сайт обновлён»; once a day the upkeep.
 *
 * Bindings: DB (D1: subscriptions, orders, everything else), SUBS (KV: stock snapshot, deploy list).
 * Secrets: BOT_TOKEN, WEBHOOK_SECRET, OWNER_CHAT_ID, GITHUB_TOKEN, TURNSTILE_SECRET (optional).
 * Vars: SITE_URL, GITHUB_REPO, CHANNEL_ID, ALLOWED_ORIGINS (optional, comma-separated, for local runs).
 */
import { CHAT_RE, esc, isOwner, safeEqual, siteButton, siteUrl } from "./util.js";
import { send, tg, answer } from "./telegram.js";
import { loadStock } from "./catalog.js";
import { subscribe, listSubs, stopAll, unsubscribeCallback, waitingCounts, arrivalText, publishedMoves, releaseArrivals, migrateKv } from "./subs.js";
import { wantCommand, customerText, linkWant, wantCallback, createSiteWant, cleanupWants, matchWants } from "./wants.js";
import { createOrder, linkCustomer, anonymizeOld, json } from "./orders.js";
import { adminApi } from "./admin-api.js";
import { cleanupSessions } from "./auth.js";
import { drain } from "./outbox.js";
import { snapshot, detectOffers, newsStart, newsMenu, newsCallback, offerCallback } from "./news.js";
import { ownerText, ownerPhoto, ownerCallback, ordersList, adminLink, pairPrompt, logout, ownerHelp, flushEdits } from "./owner.js";

const MAX_BODY = 64 * 1024;

export default {
  async fetch(request, env) {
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

    if (url.pathname === "/api/order" || url.pathname === "/api/want" || url.pathname.startsWith("/api/admin/")) {
      const cors = corsHeaders(env, request);
      if (request.method === "OPTIONS") return new Response(null, { status: cors ? 204 : 403, headers: cors ?? {} });
      if (!cors) return json({ error: "origin" }, 403);
      if (!env.DB) return json({ error: "Сервер не настроен" }, 503, cors);
      // a public form never sends much: refuse a huge body before reading it into memory
      if (!url.pathname.startsWith("/api/admin/") && Number(request.headers.get("Content-Length") ?? 0) > MAX_BODY) return json({ error: "too_large" }, 413, cors);
      let res;
      try {
        if (url.pathname.startsWith("/api/admin/")) res = await adminApi(env, request, url.pathname);
        else if (request.method !== "POST") res = json({ error: "method" }, 405);
        else res = url.pathname === "/api/order" ? await createOrder(env, request) : await createSiteWant(env, request);
      } catch (e) {
        console.error("api failed", e?.stack || e);
        res = json({ error: "server" }, 500);
      }
      const out = new Response(res.body, res);
      for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
      return out;
    }

    if (request.method === "GET" && (url.pathname === "/setup" || url.pathname === "/check")) {
      if (!env.WEBHOOK_SECRET || !safeEqual(url.searchParams.get("key") ?? "", env.WEBHOOK_SECRET)) {
        return new Response("not found", { status: 404 });
      }
      return Response.json(url.pathname === "/setup" ? await setup(env, url.origin) : await cron(env));
    }

    if (url.pathname === "/") return new Response("KHAS BOOK bot");
    return new Response("not found", { status: 404 });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(cron(env, event?.scheduledTime ? new Date(event.scheduledTime) : null));
  },
};

/** Only the site (and local runs listed in ALLOWED_ORIGINS) may call the API from a browser. */
function corsHeaders(env, request) {
  const origin = request.headers.get("Origin");
  let site = "";
  try { site = new URL(siteUrl(env)).origin; } catch { /* no SITE_URL */ }
  const allowed = [site, ...String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim())].filter(Boolean);
  if (!origin || !allowed.includes(origin)) return null;
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

/* ───────────────────────── cron ───────────────────────── */

/** time null (tests, /check) = run every part. */
export async function cron(env, time = null) {
  const minute = time ? time.getUTCMinutes() : 0;
  const hour = time ? time.getUTCHours() : 0;
  const out = {};
  if (env.DB) {
    out.stock = await checkStock(env);
    out.edits = await flushEdits(env).catch((e) => ({ ok: false, error: String(e) }));
    out.queue = await drain(env);
    await deployNotice(env).catch((e) => console.error("deploy notice", e));
    if (!time || (hour === 0 && minute === 30)) { // 03:30 Moscow
      out.anonymized = await anonymizeOld(env);
      await cleanupSessions(env);
      await cleanupWants(env);
    }
  }
  return out;
}

/**
 * Every minute: what the published site shows. Arrivals armed by a commit (or seen here as a rise) go out
 * as soon as the book is on the site; new books and books back in stock go to «Ищу книгу» and to the owner.
 */
export async function checkStock(env) {
  await migrateKv(env);
  const catalog = await loadStock(env, true);
  if (!catalog.ok) return { ok: false, error: catalog.error, sent: 0 };
  const prev = await snapshot(env, catalog);
  await publishedMoves(env, prev, catalog); // no snapshot yet: a rise over the baseline
  // «Ищу книгу» before the arrivals: a person who also waits for this very book gets only the arrival
  const wants = prev ? await matchWants(env, catalog, prev) : 0;
  const sent = await releaseArrivals(env, catalog);
  await detectOffers(env, catalog, prev);
  return { ok: true, sent: sent + wants };
}

/** After an admin or bot commit: once the published site is built from it, tell the owner. */
async function deployNotice(env) {
  let list = [];
  try { list = JSON.parse((await env.SUBS.get("deploy")) || "[]"); } catch { return; }
  if (!Array.isArray(list) || !list.length) return;
  const stock = await loadStock(env, true);
  if (!stock.ok || !stock.build) return;
  const i = list.findIndex((d) => d.sha === stock.build);
  const stale = list.filter((d) => Date.now() - d.t > 30 * 60_000);
  if (i < 0 && !stale.length) return; // not built yet
  const doneList = i >= 0 ? list.slice(0, i + 1) : [];
  const rest = list.slice(i + 1).filter((d) => !stale.includes(d));
  await env.SUBS.put("deploy", JSON.stringify(rest));
  if (doneList.length && env.OWNER_CHAT_ID) {
    const what = doneList.map((d) => `• ${esc(d.message)}`).slice(-5).join("\n");
    await send(env, env.OWNER_CHAT_ID, `Сайт обновлён:\n${what}`);
  }
}

/* ───────────────────────── updates ───────────────────────── */

export async function handleUpdate(update, env) {
  if (update.callback_query) return handleCallback(update.callback_query, env);
  const msg = update.message;
  if (!msg || !msg.chat) return;
  if (msg.chat.type !== "private") return; // the bot is not for groups: ignore, do not reply
  const chat = String(msg.chat.id);
  if (!CHAT_RE.test(chat)) return;
  const owner = isOwner(env, chat);

  if (owner && Array.isArray(msg.photo) && msg.photo.length && env.DB) return ownerPhoto(env, chat, msg);
  if (typeof msg.text !== "string") return;
  const text = msg.text.trim().slice(0, 300);
  const [cmdRaw] = text.split(/\s+/, 1);
  const arg = text.slice(cmdRaw.length).trim();
  const cmd = cmdRaw.toLowerCase().replace(/@.*$/, ""); // /start@khasbook_bot

  if (cmd === "/start") {
    if (arg.startsWith("n_") && env.DB) return subscribe(env, chat, arg.slice(2));
    if ((arg === "want" || arg.startsWith("w_")) && env.DB) return arg === "want" ? wantCommand(env, chat, "") : linkWant(env, chat, arg);
    if (arg.startsWith("o_") && env.DB) return linkCustomer(env, chat, arg);
    if (arg === "news" && env.DB) return newsStart(env, chat);
    if (arg.startsWith("a_") && owner && env.DB) return pairPrompt(env, chat, arg.slice(2));
    return send(env, chat, welcomeText(), { reply_markup: siteButton(env, "Открыть каталог", "/catalog/") });
  }
  if (!env.DB) return send(env, chat, helpText(owner));
  if (cmd === "/list") return listSubs(env, chat);
  if (cmd === "/want") return wantCommand(env, chat, arg);
  if (cmd === "/stop") return stopAll(env, chat);
  if (cmd === "/news" && env.DB) return newsMenu(env, chat);
  if (cmd === "/help") return send(env, chat, helpText(owner));
  if (owner) {
    if (cmd === "/stats") return stats(env, chat);
    if (cmd === "/check") {
      const r = (await cron(env)).stock;
      return send(env, chat, r.ok ? `Проверка остатков: разослано уведомлений — ${r.sent}.` : `Не удалось прочитать остатки: ${esc(r.error)}`);
    }
    if (cmd === "/demo") return demo(env, chat);
    if (cmd === "/orders") return ordersList(env, chat);
    if (cmd === "/admin") return adminLink(env, chat);
    if (cmd === "/logout") return logout(env, chat);
    if (!text.startsWith("/")) return ownerText(env, chat, text);
  } else if (!text.startsWith("/")) {
    const r = await customerText(env, chat, text);
    if (r) return r;
  }
  return send(env, chat, helpText(owner));
}

async function handleCallback(q, env) {
  const chat = String(q.message?.chat?.id ?? q.from?.id ?? "");
  const data = typeof q.data === "string" ? q.data.slice(0, 64) : "";
  if (!CHAT_RE.test(chat)) return answer(env, q.id);

  const x = /^x:([a-z0-9-]{1,60})$/.exec(data);
  if (x && env.DB) return unsubscribeCallback(env, q, chat, x[1]);
  if (env.DB && /^w:/.test(data)) return wantCallback(env, q, chat, data);
  if (env.DB && /^g:/.test(data)) return newsCallback(env, q, chat, data);
  // order, book and post keys work only for the owner, wherever the callback came from
  if (env.DB && isOwner(env, chat) && String(q.from?.id ?? chat) === chat) {
    if (/^p:/.test(data)) return offerCallback(env, q, data);
    if (/^[oba]:/.test(data)) return ownerCallback(env, q, chat, data);
  }
  return answer(env, q.id);
}

/* ───────────────────────── owner tools kept from the first version ───────────────────────── */

async function stats(env, chat) {
  const counts = await waitingCounts(env);
  if (!Object.keys(counts).length) return send(env, chat, "Сейчас никто не ждёт поступлений.");
  const catalog = await loadStock(env);
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([s, n]) => `${n} — ${esc((catalog.ok && catalog.books.get(s)?.title) || s)}`);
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
      { command: "want", description: "Ищу книгу — сообщить, когда появится" },
      { command: "list", description: "Мои подписки и запросы" },
      { command: "news", description: "Новинки магазина" },
      { command: "stop", description: "Отписаться от всего" },
      { command: "help", description: "Как это работает" },
    ],
  });
  const ownerCommands = env.OWNER_CHAT_ID ? await tg(env, "setMyCommands", {
    scope: { type: "chat", chat_id: env.OWNER_CHAT_ID },
    commands: [
      { command: "orders", description: "Незакрытые заказы" },
      { command: "admin", description: "Войти в админку" },
      { command: "stats", description: "Кто чего ждёт" },
      { command: "check", description: "Проверить поступления" },
      { command: "logout", description: "Выйти из админки везде" },
      { command: "help", description: "Что умеет бот" },
    ],
  }) : { ok: true };
  const description = await tg(env, "setMyDescription", {
    description: "Бот магазина KHAS BOOK. Сообщит, когда нужная книга появится в наличии — даже если её ещё нет на сайте: просто напишите название. Пришлёт новинки и статус вашего заказа.",
  });
  return { webhook: webhook.ok, commands: commands.ok, ownerCommands: ownerCommands.ok, description: description.ok, error: webhook.description };
}

/* ───────────────────────── texts ───────────────────────── */

const welcomeText = () =>
  "Ассаляму алейкум! Это бот книжного магазина <b>KHAS BOOK</b>.\n\n" +
  "Если нужной книги нет в наличии, нажмите на её странице на сайте «Сообщить о поступлении» — " +
  "и как только книга появится, я пришлю сообщение с ценой. Если книга есть, можно ждать следующую партию: " +
  "кнопка «Сообщить о следующем поступлении».\n\n" +
  "Ищете книгу, которой нет на сайте? Напишите мне её название и автора — как только она появится, я сразу пришлю ссылку.\n\n" +
  "Ищу книгу: /want\nНовинки магазина: /news\nМои подписки: /list";

const helpText = (owner) =>
  "Я сообщаю о поступлении книг магазина KHAS BOOK, присылаю новинки и статус заказа.\n\n" +
  "Чтобы подписаться на книгу, откройте её на сайте и нажмите «Сообщить о поступлении». " +
  "Если книги на сайте нет — напишите мне её название и автора: сообщу, как только она появится.\n\n" +
  "/want — ищу книгу\n/news — новинки по жанрам\n/list — ваши подписки и запросы\n/stop — отписаться от всего" +
  (owner ? `\n\n${ownerHelp()}` : "");

