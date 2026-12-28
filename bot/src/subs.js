/**
 * «Сообщить о поступлении»: a buyer taps the key on a book page → t.me/<bot>?start=n_<slug> → subscribed (D1 subs).
 * A book can be waited for while it is in stock too ("next arrival"): every subscription keeps a baseline,
 * the stock it was made at, lowered as copies sell. An arrival is stock above it.
 *
 * An arrival is noticed two ways, and the first one wins:
 *  • at once, when the Worker itself commits books.json (admin page, the owner's edits in the bot, orders):
 *    stockEvent() gets the exact before → after of every book, so 3 → 0 → 1 is an arrival even when the
 *    site was rebuilt only once and never showed the 0;
 *  • by the published stock.json, every minute (watchStock): a rise over the last snapshot. Covers edits
 *    made in git by hand.
 * An arrived subscription is armed. The message goes in the minute's run once the site shows the book in
 * stock (a minute or so after saving: the site build), so «Заказать» opens a page where it can be ordered.
 */
import { SLUG_RE, DAY, allow, esc, rub, plural, people, isOwner, siteButton } from "./util.js";
import { send, tg, answer } from "./telegram.js";
import { loadStock } from "./catalog.js";
import { enqueue, message } from "./outbox.js";
import { listWants, wantRow } from "./wants.js";

const MAX_SUBS_PER_USER = 30;

export async function subscribe(env, chat, slug) {
  if (!SLUG_RE.test(slug)) return send(env, chat, "Не нашли такую книгу. Откройте её страницу на сайте и нажмите «Сообщить о поступлении» ещё раз.");
  const catalog = await loadStock(env, true); // fresh: the baseline is what the site shows right now
  if (!catalog.ok) return send(env, chat, "Сайт сейчас недоступен, попробуйте через пару минут.");
  const book = catalog.books.get(slug);
  if (!book) return send(env, chat, "Не нашли такую книгу. Возможно, её убрали из каталога.");

  const restock = book.stock > 0;
  const already = !!(await env.DB.prepare("SELECT 1 AS x FROM subs WHERE slug = ? AND chat = ?").bind(slug, chat).first());
  if (!already) {
    const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM subs WHERE chat = ?").bind(chat).first())?.n ?? 0;
    if (n >= MAX_SUBS_PER_USER) return send(env, chat, `У вас уже ${MAX_SUBS_PER_USER} подписок — это максимум. Посмотрите список: /list`);
    await env.DB.prepare("INSERT OR IGNORE INTO subs (slug, chat, base, armed, created) VALUES (?, ?, ?, 0, ?)")
      .bind(slug, chat, Math.max(0, book.stock), Date.now()).run();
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

  if (!already && env.OWNER_CHAT_ID && !isOwner(env, chat) && (await allow(env, `note:${chat}`, 10, DAY))) {
    const waiting = (await env.DB.prepare("SELECT COUNT(*) AS n FROM subs WHERE slug = ?").bind(slug).first())?.n ?? 0;
    await send(env, env.OWNER_CHAT_ID, `Новый запрос${restock ? " о следующем поступлении" : ""} на книгу <b>«${esc(book.title)}»</b>\nЖдут: ${people(waiting)}`);
  }
}

export async function removeSub(env, chat, slug) {
  await env.DB.prepare("DELETE FROM subs WHERE slug = ? AND chat = ?").bind(slug, chat).run();
}

/** Books and «Ищу книгу» requests of one person, each with a key to remove it. */
export async function listSubs(env, chat, editMessageId) {
  const { results = [] } = await env.DB.prepare("SELECT slug FROM subs WHERE chat = ? ORDER BY created").bind(chat).all();
  const wants = await listWants(env, chat);
  const catalog = results.length ? await loadStock(env) : { ok: false };
  const title = (s) => (catalog.ok && catalog.books.get(s)?.title) || s;
  const parts = [];
  if (results.length) parts.push(`${results.length} ${plural(results.length, "книгу", "книги", "книг")}`);
  if (wants.length) parts.push(`${wants.length} ${plural(wants.length, "запрос", "запроса", "запросов")} «Ищу книгу»`);
  const text = parts.length
    ? `Вы ждёте: ${parts.join(" и ")}. Нажмите, чтобы убрать:`
    : "Подписок нет. Нажмите «Сообщить о поступлении» на странице книги на сайте, или напишите название книги, которую ищете: /want";
  const reply_markup = { inline_keyboard: [
    ...results.filter((r) => `x:${r.slug}`.length <= 64).map((r) => [{ text: `✕ ${title(r.slug)}`.slice(0, 60), callback_data: `x:${r.slug}` }]),
    ...wants.map(wantRow),
  ] };
  if (editMessageId) return tg(env, "editMessageText", { chat_id: chat, message_id: editMessageId, text, reply_markup });
  return send(env, chat, text, { reply_markup });
}

export async function unsubscribeCallback(env, q, chat, slug) {
  await removeSub(env, chat, slug);
  await answer(env, q.id, "Отписались");
  return listSubs(env, chat, q.message?.message_id);
}

export async function stopAll(env, chat) {
  const [subs, wants, news] = await env.DB.batch([
    env.DB.prepare("DELETE FROM subs WHERE chat = ? RETURNING slug").bind(chat),
    env.DB.prepare("DELETE FROM wants WHERE chat = ? RETURNING id").bind(chat),
    env.DB.prepare("DELETE FROM news WHERE chat = ? RETURNING chat").bind(chat),
  ]);
  const any = subs.results?.length || wants.results?.length || news.results?.length;
  return send(env, chat, any ? "Отписали от всех уведомлений. Больше писать не будем." : "Подписок не было.");
}

/** The person blocked the bot: forget what they wait for. */
export async function forgetUser(env, chat) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM subs WHERE chat = ?").bind(chat),
    env.DB.prepare("DELETE FROM wants WHERE chat = ?").bind(chat),
  ]);
}

/* ───────────────────────── noticing arrivals ───────────────────────── */

/** slug → stock as a buyer sees it: a hidden book counts as none. */
const visibleStock = (list) => new Map((Array.isArray(list) ? list : [])
  .filter((b) => b && typeof b.slug === "string" && SLUG_RE.test(b.slug))
  .map((b) => [b.slug, b.hidden === true ? 0 : Math.max(0, Number.isInteger(b.stock) ? b.stock : 0)]));

/**
 * books.json changed by a commit of the Worker: before and after are the whole lists.
 * A rise arms every subscription of the book, a fall lowers the baselines (and disarms at 0).
 */
export async function stockEvent(env, before, after) {
  if (!env.DB) return 0;
  const a = visibleStock(before), b = visibleStock(after);
  return moveSubs(env, (slug) => [a.get(slug) ?? 0, b.get(slug) ?? 0], false);
}

async function moveSubs(env, stockOf, published) {
  const { results = [] } = await env.DB.prepare("SELECT DISTINCT slug FROM subs").all();
  const st = [];
  for (const { slug } of results) {
    const [was, now] = stockOf(slug);
    if (now === was) continue;
    if (now > was) {
      // a rise in the published file only counts above the baseline: the commit may have armed it already
      st.push(published
        ? env.DB.prepare("UPDATE subs SET armed = 1 WHERE slug = ? AND base < ?").bind(slug, now)
        : env.DB.prepare("UPDATE subs SET armed = 1 WHERE slug = ?").bind(slug));
    } else {
      // the published file lags behind the commits: it may still show an old fall after an arrival was armed
      st.push(published
        ? env.DB.prepare("UPDATE subs SET base = MIN(base, ?) WHERE slug = ? AND armed = 0").bind(now, slug)
        : env.DB.prepare("UPDATE subs SET base = MIN(base, ?1), armed = CASE WHEN ?1 = 0 THEN 0 ELSE armed END WHERE slug = ?2").bind(now, slug));
    }
  }
  if (st.length) await env.DB.batch(st);
  return st.length;
}

/** The published stock moved between two snapshots ({ slug: stock }). */
export function publishedMoves(env, prev, catalog) {
  return moveSubs(env, (slug) => {
    const b = catalog.books.get(slug);
    return [Math.max(0, prev?.[slug] ?? 0), b && !b.hidden ? Math.max(0, b.stock) : 0];
  }, true);
}

/** Queue the messages of armed subscriptions whose book the site already shows in stock. */
export async function releaseArrivals(env, catalog) {
  const { results: armed = [] } = await env.DB.prepare("SELECT DISTINCT slug FROM subs WHERE armed = 1").all();
  const ready = armed.map((r) => r.slug).filter((s) => { const b = catalog.books.get(s); return b && !b.hidden && b.stock > 0; });
  if (!ready.length) return 0;
  const out = [];
  let queued = 0;
  for (const slug of ready) {
    const book = catalog.books.get(slug);
    // taken by deleting: a second run at the same time finds nothing, so nobody gets it twice
    const { results = [] } = await env.DB.prepare("DELETE FROM subs WHERE slug = ? AND armed = 1 RETURNING chat, base").bind(slug).all();
    for (const r of results) {
      out.push({ kind: "arrival", ref: slug, body: message(r.chat, arrivalText(book, r.base > 0), { reply_markup: siteButton(env, "Заказать", `/book/${slug}/`) }) });
    }
    queued += results.length;
    if (results.length && env.OWNER_CHAT_ID) {
      out.push({ kind: "owner", body: message(env.OWNER_CHAT_ID, `Книга <b>«${esc(book.title)}»</b> поступила. Уведомление отправляем: ${people(results.length)}.`) });
    }
  }
  await enqueue(env, out);
  return queued;
}

/** Who waits for what: { slug: count }. */
export async function waitingCounts(env) {
  const { results = [] } = await env.DB.prepare("SELECT slug, COUNT(*) AS n FROM subs GROUP BY slug").all();
  return Object.fromEntries(results.map((r) => [r.slug, r.n]));
}

export function arrivalText(book, restock = false) {
  const lines = [restock ? "<b>Новое поступление</b>" : "<b>Книга появилась в наличии</b>", "", `<b>«${esc(book.title)}»</b>`];
  if (book.author) lines.push(esc(book.author));
  lines.push("", book.price != null ? `Цена: <b>${rub(book.price)}</b>` : "Цена: по запросу");
  if (book.stock <= 3) lines.push(`Осталось ${book.stock} шт. — успейте заказать`);
  lines.push("", "Вы получили это сообщение, потому что просили сообщить о поступлении. Отписаться: /stop");
  return lines.join("\n");
}

/* ───────────────────────── the first version kept subscriptions in KV ───────────────────────── */

/** Once: copy the KV subscriptions (s:<slug>:<chat>, metadata { t, b }) into D1 and drop the old keys. */
export async function migrateKv(env) {
  if (!env.SUBS || (await env.SUBS.get("waiting")) === null) return 0;
  const keys = [];
  let cursor;
  do {
    const page = await env.SUBS.list({ cursor });
    keys.push(...page.keys);
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  const st = [];
  for (const k of keys) {
    const m = /^s:([a-z0-9-]{1,80}):(\d{1,20})$/.exec(k.name);
    if (!m) continue;
    const base = Number.isInteger(k.metadata?.b) && k.metadata.b > 0 ? k.metadata.b : 0;
    const t = Number.isFinite(k.metadata?.t) ? k.metadata.t : Date.now();
    st.push(env.DB.prepare("INSERT OR IGNORE INTO subs (slug, chat, base, armed, created) VALUES (?, ?, ?, 0, ?)").bind(m[1], m[2], base, t));
  }
  for (let i = 0; i < st.length; i += 50) await env.DB.batch(st.slice(i, i + 50));
  for (const k of keys) if (/^(s|u):/.test(k.name) || k.name === "waiting" || k.name === "seen") await env.SUBS.delete(k.name);
  return st.length;
}
