/**
 * «Сообщить о поступлении»: a buyer taps the key on a book page → t.me/<bot>?start=n_<slug> → subscribed.
 * A book can be waited for while it is in stock too ("next arrival"): every subscription keeps a baseline,
 * the stock it was made at (lowered as copies sell). An arrival is stock above it, so an out-of-stock wait
 * (baseline 0) fires on the first copy, a restock wait on the next delivery.
 *
 * KV (binding SUBS):
 *   s:<slug>:<chat>  subscription, metadata { t, b }, b = baseline
 *   u:<chat>:<slug>  the same, indexed per user (for /list, /stop, the per-user cap)
 *   waiting          JSON array of slugs that have subscribers (one read per run instead of a list per book)
 *   seen             JSON { slug: stock } as of the last run: a book is looked at only when its stock moved
 */
import { SLUG_RE, esc, rub, plural, people, isOwner, siteButton } from "./util.js";
import { send, tg, answer } from "./telegram.js";
import { loadStock } from "./catalog.js";
import { enqueue, message } from "./outbox.js";

const MAX_SUBS_PER_USER = 30;

export async function subscribe(env, chat, slug) {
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
    await send(env, env.OWNER_CHAT_ID, `Новый запрос${restock ? " о следующем поступлении" : ""} на книгу <b>«${esc(book.title)}»</b>\nЖдут: ${people(waiting)}`);
  }
}

export async function removeSub(env, chat, slug) {
  await env.SUBS.delete(`s:${slug}:${chat}`);
  await env.SUBS.delete(`u:${chat}:${slug}`);
}

export async function listSubs(env, chat, editMessageId) {
  const keys = (await listAll(env, `u:${chat}:`)).map((k) => k.split(":")[2]);
  const catalog = await loadStock(env);
  const title = (s) => (catalog.ok && catalog.books.get(s)?.title) || s;
  const text = keys.length
    ? `Вы ждёте ${keys.length} ${plural(keys.length, "книгу", "книги", "книг")}. Нажмите на книгу, чтобы отписаться:`
    : "Подписок нет. Нажмите «Сообщить о поступлении» на странице книги на сайте.";
  const reply_markup = { inline_keyboard: keys.filter((s) => `x:${s}`.length <= 64).map((s) => [{ text: `✕ ${title(s)}`.slice(0, 60), callback_data: `x:${s}` }]) };
  if (editMessageId) return tg(env, "editMessageText", { chat_id: chat, message_id: editMessageId, text, reply_markup });
  return send(env, chat, text, { reply_markup });
}

export async function unsubscribeCallback(env, q, chat, slug) {
  await removeSub(env, chat, slug);
  await answer(env, q.id, "Отписались");
  return listSubs(env, chat, q.message?.message_id);
}

export async function stopAll(env, chat) {
  const keys = await listAll(env, `u:${chat}:`);
  for (const k of keys) await removeSub(env, chat, k.split(":")[2]);
  const news = env.DB ? await env.DB.prepare("DELETE FROM news WHERE chat = ? RETURNING chat").bind(chat).all() : { results: [] };
  const any = keys.length || news.results?.length;
  return send(env, chat, any ? "Отписали от всех уведомлений. Больше писать не будем." : "Подписок не было.");
}

export async function forgetUser(env, chat) {
  for (const k of await listAll(env, `u:${chat}:`)) await removeSub(env, chat, k.split(":")[2]);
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
async function readSeen(env) {
  try {
    const v = JSON.parse((await env.SUBS.get("seen")) || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

/** The stock a subscription was made at (0 for an out-of-stock wait and for old subscriptions). */
const baseOf = (meta) => (meta && Number.isInteger(meta.b) && meta.b > 0 ? meta.b : 0);

/** Looks at the published stock and queues one message per subscriber whose book arrived. */
export async function checkArrivals(env, catalog) {
  const waiting = await readWaiting(env);
  const seen = await readSeen(env);
  const nextSeen = {};
  let queued = 0;
  const stillWaiting = [];
  const out = [];

  for (const slug of waiting) {
    const book = catalog.books.get(slug);
    if (!book) { stillWaiting.push(slug); continue; }
    nextSeen[slug] = book.stock;
    if (seen[slug] === book.stock) { stillWaiting.push(slug); continue; } // nothing moved: no KV reads

    let n = 0, left = 0;
    for (const { name: key, metadata } of await listAll(env, `s:${slug}:`, true)) {
      const chat = key.split(":")[2];
      const base = baseOf(metadata);
      if (book.stock <= base) {
        // copies were sold: the next arrival is counted from what is left
        if (book.stock < base) await env.SUBS.put(key, "1", { metadata: { ...metadata, b: Math.max(0, book.stock) } });
        left++;
        continue;
      }
      out.push({ kind: "arrival", ref: slug, body: message(chat, arrivalText(book, base > 0), { reply_markup: siteButton(env, "Заказать", `/book/${slug}/`) }) });
      await removeSub(env, chat, slug); // one notification per subscription
      n++;
    }
    if (left) stillWaiting.push(slug);
    queued += n;
    if (n && env.OWNER_CHAT_ID) {
      out.push({ kind: "owner", body: message(env.OWNER_CHAT_ID, `Книга <b>«${esc(book.title)}»</b> поступила. Уведомление отправляем: ${people(n)}.`) });
    }
  }
  await enqueue(env, out);
  if (stillWaiting.length !== waiting.length) await env.SUBS.put("waiting", JSON.stringify(stillWaiting));
  for (const s of Object.keys(nextSeen)) if (!stillWaiting.includes(s)) delete nextSeen[s];
  if (JSON.stringify(nextSeen) !== JSON.stringify(seen)) await env.SUBS.put("seen", JSON.stringify(nextSeen));
  return { ok: true, sent: queued };
}

/** Who waits for what: { slug: count }. */
export async function waitingCounts(env) {
  const counts = {};
  for (const k of await listAll(env, "s:")) { const s = k.split(":")[1]; counts[s] = (counts[s] ?? 0) + 1; }
  return counts;
}

export function arrivalText(book, restock = false) {
  const lines = [restock ? "<b>Новое поступление</b>" : "<b>Книга появилась в наличии</b>", "", `<b>«${esc(book.title)}»</b>`];
  if (book.author) lines.push(esc(book.author));
  lines.push("", book.price != null ? `Цена: <b>${rub(book.price)}</b>` : "Цена: по запросу");
  if (book.stock <= 3) lines.push(`Осталось ${book.stock} шт. — успейте заказать`);
  lines.push("", "Вы получили это сообщение, потому что просили сообщить о поступлении. Отписаться: /stop");
  return lines.join("\n");
}

/** KV lists come in pages: always read all of them. withMeta: { name, metadata } instead of names. */
export async function listAll(env, prefix, withMeta = false) {
  const names = [];
  let cursor;
  do {
    const page = await env.SUBS.list({ prefix, cursor });
    for (const k of page.keys) names.push(withMeta ? { name: k.name, metadata: k.metadata } : k.name);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return names;
}
