/**
 * New books and books back in stock.
 *  • Every minute the cron compares the published stock.json with the last snapshot (KV "allstock"). A new slug or a
 *    0 → n stock is offered to the owner as a ready post with keys: В канал / Подписчикам / Оба / Не надо.
 *    The offer comes only once the site shows the book, so the «Заказать» link in the post works.
 *  • Customers subscribe with /start news (or /news) and pick genres; '*' = all.
 */
import { SLUG_RE, esc, rub, people, siteUrl } from "./util.js";
import { send, tg, answer, edit } from "./telegram.js";
import { loadStock } from "./catalog.js";
import { enqueue, message } from "./outbox.js";

/* ───────────────────────── offers to the owner ───────────────────────── */

/** The published stock as of the last run ({ slug: stock }), and remember the new one. null on the first run. */
export async function snapshot(env, catalog) {
  let prev = null;
  try { prev = JSON.parse((await env.SUBS.get("allstock")) || "null"); } catch { /* reset */ }
  const cur = Object.fromEntries([...catalog.books.values()].map((b) => [b.slug, b.stock]));
  if (JSON.stringify(prev) !== JSON.stringify(cur)) await env.SUBS.put("allstock", JSON.stringify(cur));
  return prev && typeof prev === "object" && !Array.isArray(prev) ? prev : null;
}

export async function detectOffers(env, catalog, prev) {
  if (!prev || !env.OWNER_CHAT_ID) return 0; // first run: only remember

  const offers = [];
  for (const b of catalog.books.values()) {
    if (!(b.slug in prev) && b.stock > 0) offers.push({ book: b, kind: "new" });
    else if (prev[b.slug] === 0 && b.stock > 0) offers.push({ book: b, kind: "back" });
  }
  for (const { book, kind } of offers.slice(0, 10)) {
    await env.DB.prepare("INSERT OR IGNORE INTO posts (slug, kind, created, status) VALUES (?, ?, ?, 'offered')").bind(book.slug, kind, Date.now()).run();
    const k = kind === "new" ? "n" : "b";
    const keys = { inline_keyboard: [
      [{ text: "В канал", callback_data: `p:c:${k}:${book.slug}` }, { text: "Подписчикам", callback_data: `p:s:${k}:${book.slug}` }],
      [{ text: "И туда, и туда", callback_data: `p:b:${k}:${book.slug}` }, { text: "Не надо", callback_data: `p:x:${k}:${book.slug}` }],
    ] };
    const intro = kind === "new" ? "На сайте появилась новая книга. Опубликовать?" : "Книга снова в наличии. Сообщить?";
    await enqueue(env, [{ kind: "owner", body: message(env.OWNER_CHAT_ID, `${intro}\n\n${postText(env, book, kind)}`, { reply_markup: keys }) }]);
  }
  return offers.length;
}

export function postText(env, book, kind) {
  const lines = [kind === "new" ? "<b>Новинка</b>" : "<b>Снова в наличии</b>", "", `<b>«${esc(book.title)}»</b>`];
  if (book.author) lines.push(esc(book.author));
  if (book.excerpt) lines.push("", esc(book.excerpt));
  lines.push("", book.price != null ? `Цена: <b>${rub(book.price)}</b>` : "Цена: по запросу");
  if (book.stock > 0 && book.stock <= 3) lines.push(`Осталось ${book.stock} шт.`);
  return lines.join("\n");
}

const orderKey = (env, slug) => ({ inline_keyboard: [[{ text: "Заказать", url: `${siteUrl(env)}/book/${slug}/` }]] });

/** A post with the cover when the site has a JPEG of it (Telegram does not take WebP as a photo). */
function postPayload(env, chat, book, kind, footer = "") {
  const text = postText(env, book, kind) + footer;
  if (book.tgPhoto) return { method: "sendPhoto", body: { chat_id: chat, photo: `${siteUrl(env)}/${book.tgPhoto}`, caption: text, parse_mode: "HTML", reply_markup: orderKey(env, book.slug) } };
  return { method: "sendMessage", body: message(chat, text, { reply_markup: orderKey(env, book.slug) }) };
}

export async function offerCallback(env, q, data) {
  const m = /^p:([csbx]):([nb]):([a-z0-9-]{1,60})$/.exec(data);
  if (!m) return answer(env, q.id);
  const [, act, k, slug] = m;
  const kind = k === "n" ? "new" : "back";
  const chat = q.message?.chat?.id;
  const msgId = q.message?.message_id;
  const done = async (text) => {
    await answer(env, q.id);
    await tg(env, "editMessageReplyMarkup", { chat_id: chat, message_id: msgId, reply_markup: { inline_keyboard: [] } });
    await env.DB.prepare("UPDATE posts SET status = ? WHERE slug = ? AND status = 'offered'").bind(act === "x" ? "skipped" : "done", slug).run();
    return send(env, chat, text);
  };
  if (act === "x") return done("Хорошо, не публикуем.");

  const catalog = await loadStock(env);
  const book = catalog.ok && catalog.books.get(slug);
  if (!book) return done("Книги уже нет на сайте.");
  const report = [];
  if (act === "c" || act === "b") {
    if (!env.CHANNEL_ID) report.push("Канал не настроен (CHANNEL_ID).");
    else {
      const p = postPayload(env, env.CHANNEL_ID, book, kind);
      const r = await tg(env, p.method, p.body);
      report.push(r.ok ? "Опубликовано в канал." : `Канал не принял пост: ${esc(r.description ?? "ошибка")}. Бот должен быть администратором канала.`);
    }
  }
  if (act === "s" || act === "b") {
    const { results = [] } = await env.DB.prepare("SELECT chat, genres FROM news").all();
    const to = results.filter((r) => wants(r.genres, book.genre)).map((r) => r.chat);
    const footer = "\n\nНастроить или отписаться: /news";
    await enqueue(env, to.map((c) => ({ kind: "news", ref: c, ...postPayload(env, c, book, kind, footer) })));
    report.push(to.length ? `Рассылаем подписчикам: ${people(to.length)}.` : "Подписчиков на новинки пока нет.");
  }
  return done(report.join("\n"));
}

const wants = (genres, genre) => {
  if (genres === "*") return true;
  try { const g = JSON.parse(genres); return Array.isArray(g) && g.includes(genre); } catch { return false; }
};

/* ───────────────────────── the customer's newsletter ───────────────────────── */

export async function newsStart(env, chat) {
  await env.DB.prepare("INSERT INTO news (chat, genres, created) VALUES (?, '*', ?) ON CONFLICT(chat) DO NOTHING").bind(chat, Date.now()).run();
  return newsMenu(env, chat, null, "Готово! Будем присылать новинки и книги, которые снова появились в наличии.\n\nМожно оставить только нужные жанры:");
}

export async function newsMenu(env, chat, editId, intro) {
  const row = await env.DB.prepare("SELECT genres FROM news WHERE chat = ?").bind(chat).first();
  if (!row) {
    const text = "Вы не подписаны на новинки.";
    const kb = { inline_keyboard: [[{ text: "Подписаться на новинки", callback_data: "g:on" }]] };
    return editId ? edit(env, chat, editId, text, { reply_markup: kb }) : send(env, chat, text, { reply_markup: kb });
  }
  const catalog = await loadStock(env);
  const genres = catalog.ok ? catalog.genres : [];
  const all = row.genres === "*";
  let picked = [];
  try { picked = all ? [] : JSON.parse(row.genres); } catch { /* none */ }
  const kb = [[{ text: `${all ? "● " : ""}Все жанры`, callback_data: "g:*" }]];
  for (let i = 0; i < genres.length; i += 2) {
    kb.push(genres.slice(i, i + 2).map((g) => ({ text: `${!all && picked.includes(g.slug) ? "● " : ""}${g.title}`.slice(0, 40), callback_data: `g:${g.slug}` })));
  }
  kb.push([{ text: "Отписаться от новинок", callback_data: "g:off" }]);
  const text = `${intro ?? "Новинки KHAS BOOK"}\n\nСейчас: ${all ? "все жанры" : picked.map((s) => genres.find((g) => g.slug === s)?.title ?? s).join(", ") || "ничего не выбрано"}.`;
  return editId ? edit(env, chat, editId, text, { reply_markup: { inline_keyboard: kb } }) : send(env, chat, text, { reply_markup: { inline_keyboard: kb } });
}

export async function newsCallback(env, q, chat, data) {
  const arg = data.slice(2);
  const msgId = q.message?.message_id;
  if (arg === "off") {
    await env.DB.prepare("DELETE FROM news WHERE chat = ?").bind(chat).run();
    await answer(env, q.id, "Отписались от новинок");
    return newsMenu(env, chat, msgId);
  }
  if (arg === "on" || arg === "*") {
    await env.DB.prepare("INSERT INTO news (chat, genres, created) VALUES (?, '*', ?) ON CONFLICT(chat) DO UPDATE SET genres = '*'").bind(chat, Date.now()).run();
    await answer(env, q.id, "Все жанры");
    return newsMenu(env, chat, msgId);
  }
  if (!SLUG_RE.test(arg)) return answer(env, q.id);
  const row = await env.DB.prepare("SELECT genres FROM news WHERE chat = ?").bind(chat).first();
  let picked = [];
  if (row && row.genres !== "*") { try { picked = JSON.parse(row.genres); } catch { /* none */ } }
  picked = picked.includes(arg) ? picked.filter((s) => s !== arg) : [...picked, arg].slice(0, 30);
  const value = picked.length ? JSON.stringify(picked) : "*";
  await env.DB.prepare("INSERT INTO news (chat, genres, created) VALUES (?, ?, ?) ON CONFLICT(chat) DO UPDATE SET genres = excluded.genres").bind(chat, value, Date.now()).run();
  await answer(env, q.id);
  return newsMenu(env, chat, msgId);
}
