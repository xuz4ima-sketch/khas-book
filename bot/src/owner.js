/**
 * The owner's tools in the bot (only from OWNER_CHAT_ID):
 *  • any text = book search → a card with [−] n [+] and «Изменить цену»; edits wait ~15 s in D1 and go
 *    to the site together in one commit (the cron, or «Сохранить сейчас»), so a run of taps is one rebuild;
 *  • a photo with a caption «Название — Автор, 650, 5 шт» = a draft of a new book, finished in the admin panel;
 *  • /orders, the order cards' keys, /admin (a login link), /logout;
 *  • «Войти» for the admin app on the home screen (/start a_<code>, see auth.js).
 */
import { search } from "../../src/lib/search.ts";
import { esc, rub, books as nBooks, siteUrl, shortId } from "./util.js";
import { send, edit, answer } from "./telegram.js";
import { loadBooks } from "./catalog.js";
import { githubReady, updateJson } from "./github.js";
import { STATUS, getOrder, listOrders, orderAction, ownerCard, refreshCard } from "./orders.js";
import { PAIR_RE, answerPair, createLogin, loginUrl, logoutAll, pairWaiting } from "./auth.js";
import { setState, takeState } from "./states.js";
import { createWant } from "./wants.js";

const EDIT_DELAY = 15_000;

/** Owner's plain text: a pending reply first (price, track number), else a book search. */
export async function ownerText(env, chat, text) {
  const st = await takeState(env, chat);
  if (st?.kind === "want") return createWant(env, chat, text);
  if (st?.kind === "track") {
    if (/^(нет|без|-)$/i.test(text)) return ship(env, chat, st.data, "");
    return ship(env, chat, st.data, text);
  }
  if (st?.kind === "price" || st?.kind === "draftprice") {
    const n = Number(text.replace(/[\s₽рруб.]/gi, ""));
    if (!Number.isInteger(n) || n < 0 || n > 1_000_000) {
      await setState(env, chat, st.kind, st.data);
      return send(env, chat, "Пришлите цену числом, например 650.");
    }
    if (st.kind === "draftprice") return setDraftPrice(env, chat, st.data, n);
    await queueEdit(env, st.data, { price: n });
    return bookCard(env, chat, st.data, null, `Цена ${rub(n)} сохранится на сайте в течение минуты.`);
  }
  return findBook(env, chat, text);
}

/* ───────────────────────── books: search, stock, price ───────────────────────── */

async function findBook(env, chat, query) {
  const cat = await loadBooks(env);
  if (!cat.ok) return send(env, chat, "Каталог сейчас недоступен, попробуйте через минуту.");
  const docs = [...cat.books.values()].map((b) => ({ kind: "book", slug: b.slug, title: b.title, author: b.author, href: "" }));
  const found = search(docs, query, 6);
  if (!found.length) return send(env, chat, `Не нашёл книгу «${esc(query.slice(0, 60))}». Попробуйте часть названия или автора.\n\nПодсказка: /help`);
  if (found.length === 1) return bookCard(env, chat, found[0].slug);
  return send(env, chat, "Какую книгу?", {
    reply_markup: { inline_keyboard: found.map((d) => [{ text: `${d.title}`.slice(0, 60), callback_data: `b:v:${d.slug}`.slice(0, 64) }]) },
  });
}

async function pending(env, slug) {
  return env.DB.prepare("SELECT stock_delta, price FROM edits WHERE slug = ?").bind(slug).first();
}

async function bookCard(env, chat, slug, editId = null, note = "") {
  const cat = await loadBooks(env);
  const b = cat.ok && cat.books.get(slug);
  if (!b) return send(env, chat, "Книга не найдена: возможно, её удалили.");
  const p = await pending(env, slug);
  const stock = Math.max(0, b.stock + (p?.stock_delta ?? 0));
  const price = p?.price ?? b.price;
  const waiting = !!p && ((p.stock_delta ?? 0) !== 0 || p.price != null);
  const lines = [
    `<b>«${esc(b.title)}»</b>${b.author ? `\n${esc(b.author)}` : ""}`,
    "",
    `Цена: <b>${price != null ? rub(price) : "по запросу"}</b>`,
    `В наличии: <b>${stock} шт.</b>`,
  ];
  if (waiting) lines.push("", "Изменения уйдут на сайт в течение минуты.");
  if (note) lines.push("", note);
  const kb = { inline_keyboard: [
    [{ text: "−", callback_data: `b:-:${slug}` }, { text: `${stock} шт.`, callback_data: `b:v:${slug}` }, { text: "+", callback_data: `b:+:${slug}` }],
    [{ text: "Изменить цену", callback_data: `b:p:${slug}` }, { text: "На сайте", url: `${siteUrl(env)}/book/${slug}/` }],
    ...(waiting ? [[{ text: "Сохранить сейчас", callback_data: `b:w:${slug}` }]] : []),
  ] };
  if (!githubReady(env)) lines.push("", "GitHub не подключён: изменения не сохранятся.");
  return editId ? edit(env, chat, editId, lines.join("\n"), { reply_markup: kb }) : send(env, chat, lines.join("\n"), { reply_markup: kb });
}

async function queueEdit(env, slug, { delta = 0, price } = {}) {
  await env.DB.prepare(
    `INSERT INTO edits (slug, stock_delta, price, updated) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(slug) DO UPDATE SET stock_delta = stock_delta + ?2, price = COALESCE(?3, price), updated = ?4`,
  ).bind(slug, delta, price ?? null, Date.now()).run();
}

/** Save the queued bot edits to books.json in one commit: those older than EDIT_DELAY, or all with force. */
export async function flushEdits(env, force = false) {
  if (!githubReady(env)) return { ok: true, count: 0 };
  const cutoff = force ? Date.now() + 1 : Date.now() - EDIT_DELAY;
  const { results = [] } = await env.DB.prepare("SELECT * FROM edits WHERE updated < ?").bind(cutoff).all();
  if (!results.length) return { ok: true, count: 0 };
  const r = await updateJson(env, "content/books.json", `Бот: остатки и цены (${nBooks(results.length)})`, (list) => {
    for (const e of results) {
      const b = Array.isArray(list) && list.find((x) => x && x.slug === e.slug);
      if (!b) continue;
      if (e.stock_delta) b.stock = Math.max(0, (Number.isInteger(b.stock) ? b.stock : 0) + e.stock_delta);
      if (e.price != null) b.price = e.price;
    }
  });
  if (r.ok) {
    // only the rows that were saved: a tap made meanwhile has a newer `updated` and stays
    await env.DB.batch(results.map((e) => env.DB.prepare("DELETE FROM edits WHERE slug = ? AND updated = ?").bind(e.slug, e.updated)));
  }
  return { ok: r.ok, count: results.length, error: r.error };
}

/* ───────────────────────── drafts from a photo ───────────────────────── */

/** «Название — Автор, 650, 5 шт» in any order: numbers with шт are the stock, the first other number the price. */
export function parseCaption(caption) {
  const out = { title: "", author: "", price: null, stock: 1 };
  const parts = String(caption ?? "").replace(/\s+/g, " ").trim().split(/\s*[,;\n]\s*/).filter(Boolean);
  const words = [];
  for (const p of parts) {
    const st = /^(\d{1,5})\s*(шт|экз|штук)\.?$/i.exec(p);
    const pr = /^(\d{1,7})\s*(₽|р\.?|руб\.?|rub)?$/i.exec(p);
    if (st) out.stock = Number(st[1]);
    else if (pr && out.price == null) out.price = Number(pr[1]);
    else words.push(p);
  }
  const head = words.join(", ");
  const m = /^(.+?)\s+[—–-]\s+(.+)$/.exec(head);
  if (m) { out.title = m[1].trim(); out.author = m[2].trim(); } else out.title = head;
  out.title = out.title.replace(/^[«"]|[»"]$/g, "").slice(0, 200);
  out.author = out.author.slice(0, 200);
  return out;
}

export async function ownerPhoto(env, chat, msg) {
  const photo = [...msg.photo].sort((a, b) => (b.file_size ?? b.width * b.height) - (a.file_size ?? a.width * a.height))[0];
  if (!photo?.file_id || typeof photo.file_id !== "string" || photo.file_id.length > 300) return;
  const d = parseCaption(typeof msg.caption === "string" ? msg.caption.slice(0, 500) : "");
  const id = shortId(8);
  await env.DB.prepare("INSERT INTO drafts (id, created, file_id, data, status) VALUES (?, ?, ?, ?, 'open')").bind(id, Date.now(), photo.file_id, JSON.stringify(d)).run();
  if (d.price == null) {
    await setState(env, chat, "draftprice", id);
    return send(env, chat, `${draftText(d)}\n\nСколько стоит? Пришлите цену числом.`);
  }
  return draftReady(env, chat, id, d);
}

async function setDraftPrice(env, chat, id, price) {
  const row = await env.DB.prepare("SELECT data FROM drafts WHERE id = ?").bind(id).first();
  if (!row) return send(env, chat, "Черновик не найден.");
  const d = { ...JSON.parse(row.data), price };
  await env.DB.prepare("UPDATE drafts SET data = ? WHERE id = ?").bind(JSON.stringify(d), id).run();
  return draftReady(env, chat, id, d);
}

const draftText = (d) => [
  "<b>Черновик новой книги</b>",
  `«${esc(d.title || "без названия")}»${d.author ? ` — ${esc(d.author)}` : ""}`,
  `Цена: ${d.price != null ? rub(d.price) : "—"} · ${d.stock} шт.`,
].join("\n");

async function draftReady(env, chat, id, d) {
  const token = await createLogin(env, 24 * 3600_000);
  return send(env, chat, `${draftText(d)}\n\nДальше в админке: выровнять обложку по углам, выбрать жанр и опубликовать.`, {
    reply_markup: { inline_keyboard: [[{ text: "Обрезать и опубликовать", url: loginUrl(siteUrl(env), token, `&draft=${id}`) }]] },
  });
}

/* ───────────────────────── orders ───────────────────────── */

export async function ordersList(env, chat) {
  const list = await listOrders(env, { status: "open", limit: 30 });
  if (!list.length) return send(env, chat, "Незакрытых заказов нет.");
  return send(env, chat, `Незакрытые заказы: ${list.length}`, {
    reply_markup: { inline_keyboard: list.map((o) => [{ text: `${o.number} · ${rub(o.sum)} · ${STATUS[o.status]}`, callback_data: `o:v:${o.number}` }]) },
  });
}

async function ship(env, chat, number, track) {
  const r = await orderAction(env, number, "ship", { track });
  if (!r.ok) {
    if (r.error?.startsWith("Трек")) { await setState(env, chat, "track", number); return send(env, chat, r.error); }
    return send(env, chat, r.error);
  }
  await refreshCard(env, r.order);
  return send(env, chat, `Заказ ${number} отмечен как отправленный${track ? `, трек ${esc(track)}` : ""}.${r.order.customer_chat ? " Покупателю сообщили." : ""}`);
}

/* ───────────────────────── callbacks ───────────────────────── */

export async function ownerCallback(env, q, chat, data) {
  const msgId = q.message?.message_id;

  const a = /^a:([yn]):([2-9a-hjkmnp-z]{8})$/.exec(data);
  if (a) {
    const ok = await answerPair(env, a[2], a[1] === "y");
    await answer(env, q.id, ok ? (a[1] === "y" ? "Вход выполнен" : "Вход отменён") : "Код устарел");
    return edit(env, chat, msgId, !ok
      ? "Код устарел. Нажмите «Войти через Telegram» в админке ещё раз."
      : a[1] === "y" ? "Готово, вход выполнен. Вернитесь в админку — она откроется сама." : "Вход отменён.");
  }

  let m = /^b:([-+vpw]):([a-z0-9-]{1,60})$/.exec(data);
  if (m) {
    const [, act, slug] = m;
    if (act === "+" || act === "-") {
      const cat = await loadBooks(env);
      const b = cat.ok && cat.books.get(slug);
      const p = await pending(env, slug);
      if (act === "-" && b && b.stock + (p?.stock_delta ?? 0) <= 0) return answer(env, q.id, "Уже 0");
      await queueEdit(env, slug, { delta: act === "+" ? 1 : -1 });
      await answer(env, q.id);
      return bookCard(env, chat, slug, msgId);
    }
    if (act === "p") {
      await setState(env, chat, "price", slug);
      await answer(env, q.id);
      return send(env, chat, "Пришлите новую цену числом, например 650.");
    }
    if (act === "w") {
      const r = await flushEdits(env, true);
      await answer(env, q.id, r.ok ? "Сохранено, сайт обновится через 1–2 минуты" : "Не получилось");
      return bookCard(env, chat, slug, msgId, r.ok ? "" : `Не сохранилось: ${esc(r.error ?? "")}`);
    }
    await answer(env, q.id);
    return bookCard(env, chat, slug, msgId);
  }

  m = /^o:([cCsnxXv]):(KB-\d{4}-[2-9A-HJKMNP-Z]{4})$/.exec(data);
  if (m) {
    const [, act, number] = m;
    const o = await getOrder(env, number);
    if (!o) return answer(env, q.id, "Заказ не найден");
    if (act === "v") { await answer(env, q.id); const c = ownerCard(o); return send(env, chat, c.text, { reply_markup: c.reply_markup }); }
    if (act === "x") {
      await answer(env, q.id);
      return edit(env, chat, msgId, `${ownerCard(o).text}\n\n<b>Отменить заказ ${number}?</b>${o.stock_taken ? " Книги вернутся в остаток." : ""}`, {
        reply_markup: { inline_keyboard: [[{ text: "Да, отменить", callback_data: `o:X:${number}` }, { text: "Назад", callback_data: `o:v:${number}` }]] },
      });
    }
    if (act === "s") {
      await setState(env, chat, "track", number);
      await answer(env, q.id);
      return send(env, chat, `Пришлите трек-номер заказа ${number} одним сообщением.`, {
        reply_markup: { inline_keyboard: [[{ text: "Без трек-номера", callback_data: `o:n:${number}` }]] },
      });
    }
    if (act === "n") { await takeState(env, chat); await answer(env, q.id); return ship(env, chat, number, ""); }

    const r = await orderAction(env, number, act === "X" ? "cancel" : "confirm", { force: act === "C" });
    if (!r.ok && r.short) {
      await answer(env, q.id, "Не хватает книг");
      return edit(env, chat, o.owner_msg ?? msgId, `${ownerCard(r.order).text}\n\n<b>Не хватает в остатке:</b>\n${esc(r.short)}`, {
        reply_markup: { inline_keyboard: [[{ text: "Подтвердить всё равно", callback_data: `o:C:${number}` }, { text: "Назад", callback_data: `o:v:${number}` }]] },
      });
    }
    await answer(env, q.id, r.ok ? (act === "X" ? "Отменён" : "Подтверждён") : r.error);
    const note = r.ok
      ? [act === "X" ? "Заказ отменён." : "Заказ подтверждён, остатки на сайте уменьшены.", r.note, r.order.customer_chat ? "Покупателю сообщили в Telegram." : "Напишите покупателю в WhatsApp сумму с доставкой."].filter(Boolean).join("\n")
      : r.error;
    const card = ownerCard(r.order ?? o, note);
    return edit(env, chat, o.owner_msg ?? msgId, card.text, { reply_markup: card.reply_markup });
  }
  return answer(env, q.id);
}

/* ───────────────────────── commands ───────────────────────── */

export async function adminLink(env, chat) {
  const token = await createLogin(env);
  return send(env, chat, "Ссылка для входа в админку. Работает 10 минут и один раз; потом вход держится, пока вы пользуетесь админкой.", {
    reply_markup: { inline_keyboard: [[{ text: "Открыть админку", url: loginUrl(siteUrl(env), token) }]] },
  });
}

/** /start a_<code>: the admin app asks to log in; the owner checks the code against the screen and taps «Войти». */
export async function pairPrompt(env, chat, code) {
  const who = PAIR_RE.test(code) ? await pairWaiting(env, code) : null;
  if (!who) return send(env, chat, "Код для входа устарел. Нажмите «Войти через Telegram» в админке ещё раз.");
  return send(env, chat, [
    "<b>Вход в админку</b>",
    `Код на экране: <b>${code.slice(0, 4)} ${code.slice(4)}</b>`,
    `Устройство: ${esc(who.device || "неизвестно")}${who.place ? `, ${esc(who.place)}` : ""} · запрос в ${who.at} МСК`,
    "",
    "Нажмите «Войти», только если сейчас вы сами нажали «Войти через Telegram» в админке и код совпадает с экраном.",
    "<b>Если эту ссылку вам кто-то прислал — это мошенники: нажмите «Это не я».</b>",
  ].join("\n"), {
    reply_markup: { inline_keyboard: [[{ text: "Войти", callback_data: `a:y:${code}` }, { text: "Это не я", callback_data: `a:n:${code}` }]] },
  });
}

export async function logout(env, chat) {
  const n = await logoutAll(env);
  return send(env, chat, n ? "Вышли из админки на всех устройствах." : "Активных входов не было.");
}

export const ownerHelp = () => [
  "<b>Для владельца</b>",
  "Напишите название книги — покажу остаток и цену, их можно поменять кнопками.",
  "Пришлите фото книги с подписью «Название — Автор, 650, 5 шт» — сделаю черновик новой книги.",
  "",
  "/orders — незакрытые заказы",
  "/admin — ссылка для входа в админку",
  "/logout — выйти из админки везде",
  "/stats — кто чего ждёт",
  "/check — проверить поступления сейчас",
  "/demo — пример уведомления",
].join("\n");

