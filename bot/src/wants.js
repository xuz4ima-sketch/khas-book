/**
 * «Ищу книгу»: a person describes a book the shop does not have (title, author: free text), in the bot
 * (/want, or just a message to the bot) or on the site (search found nothing → «Сообщить, когда появится»).
 * When the published site shows a matching book (a new one, or one back in stock), the person gets a message
 * with the link at once, without anyone in the shop doing anything.
 *
 * Matching is the site's own search (src/lib/search.ts): every word of the request must be in the title or
 * the author, tolerant to typos, ё/е and the usual spellings of Arabic names. A request stays until the person
 * removes it, so a hunter hears of every copy: once per appearance of a book (sold out and back = news again).
 *
 * The site cannot open a chat with a long text in it (a /start parameter is 64 latin characters), so it stores
 * the request first: POST /api/want → a one-time token → t.me/<bot>?start=w_<token> links it to the chat.
 */
import { search, normalize } from "../../src/lib/search.ts";
import { CHAT_RE, DAY, allow, clientKey, esc, plain, rub, people, isOwner, randomToken, siteUrl } from "./util.js";
import { send, answer, tg } from "./telegram.js";
import { loadStock } from "./catalog.js";
import { enqueue, message } from "./outbox.js";
import { setState, takeState } from "./states.js";
import { json } from "./orders.js";
import { listSubs } from "./subs.js";

const MAX_WANTS = 20;
const MAX_LEN = 120;
const TOKEN_RE = /^[\w-]{12,40}$/;

/** Words of a message that are not the book: «Здравствуйте, есть ли у вас книга …?» → «…». */
const FILLER = new Set(("здравствуйте здравствуй привет добрый день вечер утро ассаляму ассаламу ас-саляму ас-саламу салям салам " +
  "алейкум алейкуму алайкум алейкум ва рахматуллах рахматуллахи баракатух ищу ищем ищете найдите найти подскажите скажите " +
  "пожалуйста пж нужна нужен нужно нужны хочу хотел хотела бы есть ли будет будут у вас в наличии книга книгу книги книжка книжку " +
  "книжки автор автора название называется под заказ можно").split(" "));
const bare = (w) => w.toLowerCase().replace(/ё/g, "е").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

export const cleanQuery = (s) => String(s ?? "")
  .replace(/[\u0000-\u001f\u007f<>]/g, " ").split(/\s+/).filter((w) => bare(w) && !FILLER.has(bare(w))).join(" ")
  .replace(/^[\s,.;:!?—–-]+|[\s,.;:!?—–-]+$/g, "").slice(0, MAX_LEN).trim();
const usable = (q) => normalize(q).replace(/\s/g, "").length >= 3;

const doc = (b) => ({ kind: "book", slug: b.slug, title: b.title, author: b.author, href: "" });
/** Does the book answer the request? */
export const matches = (book, query) => search([doc(book)], query, 1).length > 0;

export const wantRow = (w) => [{ text: `✕ Ищу: ${w.query}`.slice(0, 60), callback_data: `w:x:${w.id}` }];

export async function listWants(env, chat) {
  const { results = [] } = await env.DB.prepare("SELECT id, query FROM wants WHERE chat = ? ORDER BY id").bind(chat).all();
  return results;
}

/* ───────────────────────── the bot ───────────────────────── */

/** /want [text]: with text saves it, without asks for it. */
export async function wantCommand(env, chat, arg) {
  if (arg.trim()) return createWant(env, chat, arg);
  await setState(env, chat, "want", "");
  return send(env, chat, "Напишите одним сообщением название книги и автора — например:\n<i>Рияд ас-Салихин, ан-Навави</i>\n\nКак только такая книга появится на сайте, пришлём сообщение со ссылкой.");
}

/** A customer's plain text: the reply to /want, else an offer to look for it. */
export async function customerText(env, chat, text) {
  const st = await takeState(env, chat);
  if (st?.kind === "want") return createWant(env, chat, text);
  const q = cleanQuery(text);
  if (!usable(q)) return null;
  await setState(env, chat, "wantask", q);
  const found = await inStock(env, q);
  const lines = [];
  if (found.length) lines.push(`По запросу «${esc(q)}» на сайте сейчас есть:`, "");
  lines.push(`Если вы ищете книгу «${esc(q)}», нажмите «Сообщить, когда появится» — бот напишет сам, как только она появится на сайте.`);
  lines.push("", "Вопросы о заказе и доставке — нам в WhatsApp, его номер есть на сайте. Что умеет бот: /help");
  return send(env, chat, lines.join("\n"), { reply_markup: { inline_keyboard: [
    ...found.map(bookKey(env)),
    [{ text: "Сообщить, когда появится", callback_data: "w:add" }],
  ] } });
}

const bookKey = (env) => (b) => [{ text: `${b.title}${b.price != null ? ` · ${rub(b.price)}` : ""}`.slice(0, 60), url: `${siteUrl(env)}/book/${b.slug}/` }];

async function inStock(env, q) {
  const catalog = await loadStock(env);
  if (!catalog.ok) return [];
  const list = [...catalog.books.values()].filter((b) => !b.hidden && b.stock > 0);
  const slugs = new Set(search(list.map(doc), q, 3).map((d) => d.slug));
  return list.filter((b) => slugs.has(b.slug));
}

export async function createWant(env, chat, text, linkedId = null) {
  const q = cleanQuery(text);
  if (!usable(q)) {
    await setState(env, chat, "want", "");
    return send(env, chat, "Напишите название книги или автора — хотя бы одно слово.");
  }
  const mine = await listWants(env, chat);
  const same = mine.find((w) => normalize(w.query) === normalize(q));
  if (!same) {
    if (mine.length >= MAX_WANTS) return send(env, chat, `У вас уже ${MAX_WANTS} запросов — это максимум. Лишние можно убрать: /list`);
    await env.DB.prepare("INSERT INTO wants (chat, token, query, created) VALUES (?, NULL, ?, ?)").bind(chat, q, Date.now()).run();
  }
  return confirmWant(env, chat, q, !same);
}

async function confirmWant(env, chat, q, isNew) {
  const found = await inStock(env, q);
  const lines = [`Готово! Ищем для вас: <b>«${esc(q)}»</b>`, "", "Как только такая книга появится на сайте, сразу пришлём сообщение со ссылкой — раньше, чем она попадёт в канал."];
  if (found.length) lines.push("", "Похожие книги есть на сайте уже сейчас:");
  lines.push("", "Ваши запросы: /list · отписаться от всего: /stop");
  await send(env, chat, lines.join("\n"), { reply_markup: { inline_keyboard: found.map(bookKey(env)) } });
  // one person cannot flood the owner's chat: at most 10 such notes a day from one account
  if (isNew && env.OWNER_CHAT_ID && !isOwner(env, chat) && (await allow(env, `note:${chat}`, 10, DAY))) {
    await send(env, env.OWNER_CHAT_ID, `Покупатель ищет книгу: <b>«${plain(q)}»</b>\nКак только такая появится на сайте, бот сообщит ему сам.`);
  }
}

/** /start w_<token>: the request made on the site. */
export async function linkWant(env, chat, arg) {
  const token = arg.slice(2);
  if (!TOKEN_RE.test(token)) return wantCommand(env, chat, "");
  const row = await env.DB.prepare("DELETE FROM wants WHERE token = ? AND chat IS NULL RETURNING query, created").bind(token).first();
  if (!row || row.created < Date.now() - DAY) return wantCommand(env, chat, "");
  return createWant(env, chat, row.query);
}

/** w:add (the offer under a plain text), w:x:<id> (from /list), w:s:<id> (under a found book). */
export async function wantCallback(env, q, chat, data) {
  if (data === "w:add") {
    const st = await takeState(env, chat);
    await answer(env, q.id);
    await tg(env, "editMessageReplyMarkup", { chat_id: chat, message_id: q.message?.message_id, reply_markup: { inline_keyboard: [] } });
    if (st?.kind !== "wantask" || !st.data) return wantCommand(env, chat, "");
    return createWant(env, chat, st.data);
  }
  const m = /^w:([xs]):(\d{1,12})$/.exec(data);
  if (!m) return answer(env, q.id);
  await env.DB.prepare("DELETE FROM wants WHERE id = ? AND chat = ?").bind(Number(m[2]), chat).run();
  await answer(env, q.id, "Больше не ищем");
  if (m[1] === "s") return tg(env, "editMessageReplyMarkup", { chat_id: chat, message_id: q.message?.message_id, reply_markup: { inline_keyboard: [q.message?.reply_markup?.inline_keyboard?.[0] ?? []].filter((r) => r.length) } });
  return listSubs(env, chat, q.message?.message_id);
}

/* ───────────────────────── the site ───────────────────────── */

/** POST /api/want { query } → { token }: the site then opens t.me/<bot>?start=w_<token>. */
export async function createSiteWant(env, request) {
  const raw = await request.text();
  if (raw.length > 2048) return json({ error: "too_large" }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ error: "bad_json" }, 400); }
  const q = cleanQuery(body?.query);
  if (!usable(q)) return json({ error: "short" }, 400);
  const ipKey = await clientKey(env, request, "want");
  if (!(await allow(env, ipKey, 10, 3600_000)) || !(await allow(env, "want:all", 500, DAY))) return json({ error: "rate" }, 429);
  const token = randomToken(12);
  await env.DB.prepare("INSERT INTO wants (chat, token, query, created) VALUES (NULL, ?, ?, ?)").bind(token, q, Date.now()).run();
  return json({ token });
}

/** Requests from the site never opened in the bot are forgotten after a day. */
export const cleanupWants = (env) => env.DB.prepare("DELETE FROM wants WHERE chat IS NULL AND created < ?").bind(Date.now() - DAY).run();

/* ───────────────────────── matching ───────────────────────── */

/**
 * Books the published site shows in stock now and did not before (new, or back from 0):
 * every request they answer gets one message.
 */
export async function matchWants(env, catalog, prev) {
  // sold out (or taken off the site): its next copy is news again for those who look for it
  const gone = Object.keys(prev ?? {}).filter((s) => prev[s] > 0 && !(catalog.books.get(s)?.stock > 0));
  for (let i = 0; i < gone.length; i += 50) {
    const part = gone.slice(i, i + 50);
    await env.DB.prepare(`DELETE FROM want_hits WHERE slug IN (${part.map(() => "?").join(",")})`).bind(...part).run();
  }
  const fresh = [...catalog.books.values()].filter((b) => !b.hidden && b.stock > 0 && !((prev?.[b.slug] ?? 0) > 0));
  if (!fresh.length) return 0;
  const { results: wants = [] } = await env.DB.prepare("SELECT id, chat, query FROM wants WHERE chat IS NOT NULL").all();
  if (!wants.length) return 0;

  const hits = [];
  for (const b of fresh) for (const w of wants) if (CHAT_RE.test(w.chat) && matches(b, w.query)) hits.push({ b, w });
  if (!hits.length) return 0;

  // once per request and book; and not twice to a person who also waits for this very book
  const slugs = [...new Set(hits.map((h) => h.b.slug))];
  const marks = slugs.map(() => "?").join(",");
  const [done, subs] = await env.DB.batch([
    env.DB.prepare(`SELECT want, slug FROM want_hits WHERE slug IN (${marks})`).bind(...slugs),
    env.DB.prepare(`SELECT chat, slug FROM subs WHERE slug IN (${marks})`).bind(...slugs),
  ]);
  const seen = new Set((done.results ?? []).map((r) => `${r.want}:${r.slug}`));
  const waits = new Set((subs.results ?? []).map((r) => `${r.chat}:${r.slug}`));
  const sentTo = new Set();
  const todo = hits.filter(({ b, w }) => {
    const k = `${w.chat}:${b.slug}`;
    if (seen.has(`${w.id}:${b.slug}`) || waits.has(k) || sentTo.has(k)) return false;
    sentTo.add(k);
    return true;
  });
  // the requests of one person that the same book answers are all marked, so none sends it again
  const t = Date.now();
  const mark = env.DB.prepare("INSERT OR IGNORE INTO want_hits (want, slug, created) VALUES (?, ?, ?)");
  const all = hits.filter(({ b, w }) => !seen.has(`${w.id}:${b.slug}`));
  for (let i = 0; i < all.length; i += 50) await env.DB.batch(all.slice(i, i + 50).map(({ b, w }) => mark.bind(w.id, b.slug, t)));

  const out = todo.map(({ b, w }) => ({ kind: "arrival", ref: b.slug, ...wantPayload(env, w, b) }));
  const perBook = new Map();
  for (const { b } of todo) perBook.set(b.slug, { b, n: (perBook.get(b.slug)?.n ?? 0) + 1 });
  if (env.OWNER_CHAT_ID) {
    for (const { b, n } of perBook.values()) {
      out.push({ kind: "owner", body: message(env.OWNER_CHAT_ID, `Книгу <b>«${esc(b.title)}»</b> искали покупатели. Сообщение со ссылкой отправляем: ${people(n)}.`) });
    }
  }
  await enqueue(env, out);
  return todo.length;
}

function wantPayload(env, w, b) {
  const lines = ["<b>Появилась книга, которую вы искали</b>", "", `<b>«${esc(b.title)}»</b>`];
  if (b.author) lines.push(esc(b.author));
  lines.push("", b.price != null ? `Цена: <b>${rub(b.price)}</b>` : "Цена: по запросу");
  if (b.stock <= 3) lines.push(`Осталось ${b.stock} шт. — успейте заказать`);
  lines.push("", `Вы искали: «${esc(w.query)}». Продолжаем искать и сообщим о других экземплярах.`);
  const reply_markup = { inline_keyboard: [
    [{ text: "Заказать", url: `${siteUrl(env)}/book/${b.slug}/` }],
    [{ text: "Больше не искать", callback_data: `w:s:${w.id}` }],
  ] };
  const text = lines.join("\n");
  if (b.tgPhoto) return { method: "sendPhoto", body: { chat_id: w.chat, photo: `${siteUrl(env)}/${b.tgPhoto}`, caption: text, parse_mode: "HTML", reply_markup } };
  return { body: message(w.chat, text, { reply_markup }) };
}
