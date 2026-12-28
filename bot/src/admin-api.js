/**
 * HTTP API for the admin page (<site>/admin/). Every route but /login and /pair needs a session token.
 * Reads come fresh from GitHub, writes are commits (see github.js); orders come from D1.
 */
import { checkSession, createPair, exchange, logoutAll, pairCheck } from "./auth.js";
import { githubReady, readJson, commit } from "./github.js";
import { allow, json, listOrders, orderAction, publicOrder, refreshCard, salesSummary } from "./orders.js";
import { waitingCounts } from "./subs.js";
import { downloadFile, send } from "./telegram.js";
import { validateBook, validateGenres, validateHome, validateLibrary, validateSettings, validateUploads } from "./validate.js";
import { UserError, clientKey, esc } from "./util.js";

const MAX_BODY = 34 * 1024 * 1024; // uploads come as base64: 24 MB of files
const FILES = { books: "content/books.json", genres: "content/genres.json", library: "content/library.json", home: "content/home.json", settings: "content/settings.json" };

export async function adminApi(env, request, path) {
  if (path === "/api/admin/login" && request.method === "POST") {
    const body = await readBody(request, 4096);
    const session = await exchange(env, body?.token, request);
    return session ? json({ ok: true, session }) : json({ error: "Ссылка для входа устарела. Напишите боту /admin и откройте новую." }, 401);
  }
  // the home screen app: a pair to confirm in the bot, then its session (see auth.js)
  if (path === "/api/admin/pair" && request.method === "POST") {
    if (!(await allow(env, await clientKey(env, request, "pair"), 20, 10 * 60_000))) return json({ error: "Слишком много попыток, подождите несколько минут" }, 429);
    return json({ ok: true, ...(await createPair(env, request)) });
  }
  if (path === "/api/admin/pair/check" && request.method === "POST") {
    const r = await pairCheck(env, (await readBody(request, 4096))?.secret, request);
    return r ? json({ ok: true, ...r }) : json({ error: "Код для входа устарел, нажмите «Войти через Telegram» ещё раз", expired: true }, 410);
  }
  if (!(await checkSession(env, request))) return json({ error: "Войдите заново: нажмите «Войти через Telegram»" }, 401);

  try {
    if (path === "/api/admin/logout" && request.method === "POST") { await logoutAll(env); return json({ ok: true }); }

    if (path === "/api/admin/content" && request.method === "GET") {
      if (!githubReady(env)) return json({ error: "GitHub не подключён: админка может только читать заказы" }, 503);
      const entries = await Promise.all(Object.entries(FILES).map(async ([k, p]) => [k, await readJson(env, p)]));
      return json({ ok: true, ...Object.fromEntries(entries) });
    }

    if (path === "/api/admin/books" && request.method === "POST") {
      const body = await readBody(request, MAX_BODY);
      return json(await saveBooks(env, body));
    }

    if (path === "/api/admin/file" && request.method === "POST") {
      const body = await readBody(request, MAX_BODY);
      return json(await saveFile(env, body));
    }

    if (path === "/api/admin/orders" && request.method === "GET") {
      const status = new URL(request.url).searchParams.get("status") || "open";
      return json({ ok: true, orders: (await listOrders(env, { status, limit: 100 })).map(publicOrder) });
    }

    const om = /^\/api\/admin\/orders\/(KB-\d{4}-[2-9A-HJKMNP-Z]{4})$/.exec(path);
    if (om && request.method === "POST") {
      const body = await readBody(request, 4096);
      const r = await orderAction(env, om[1], String(body?.action ?? ""), { force: body?.force === true, track: body?.track });
      if (r.order) await refreshCard(env, r.order, r.ok ? "Изменено в админке." : "");
      return json({ ok: r.ok, error: r.error, short: r.short, note: r.note, order: r.order ? publicOrder(r.order) : null }, r.ok ? 200 : 409);
    }

    if (path === "/api/admin/summary" && request.method === "GET") {
      const [sales, waiting] = await Promise.all([salesSummary(env), waitingCounts(env)]);
      return json({ ok: true, sales, waiting });
    }

    const dm = /^\/api\/admin\/draft\/([2-9a-hjkmnp-z]{8})(\/photo|\/done)?$/.exec(path);
    if (dm) {
      const row = await env.DB.prepare("SELECT * FROM drafts WHERE id = ?").bind(dm[1]).first();
      if (!row) return json({ error: "Черновик не найден" }, 404);
      if (!dm[2] && request.method === "GET") return json({ ok: true, draft: { id: row.id, status: row.status, ...JSON.parse(row.data) } });
      if (dm[2] === "/photo" && request.method === "GET") {
        const file = await downloadFile(env, row.file_id);
        if (!file) return json({ error: "Telegram не отдал фото" }, 502);
        return new Response(file.body, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=600" } });
      }
      if (dm[2] === "/done" && request.method === "POST") {
        await env.DB.prepare("UPDATE drafts SET status = 'done' WHERE id = ?").bind(row.id).run();
        return json({ ok: true });
      }
    }
    return json({ error: "not found" }, 404);
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, 400);
    console.error("admin api", e?.stack || e);
    return json({ error: "Ошибка на сервере, попробуйте ещё раз" }, 500);
  }
}

async function readBody(request, max) {
  const len = Number(request.headers.get("Content-Length") ?? 0);
  if (len > max) throw new UserError("Слишком большой запрос");
  const raw = await request.text();
  if (raw.length > max) throw new UserError("Слишком большой запрос");
  try { return JSON.parse(raw); } catch { throw new UserError("Неверный запрос"); }
}

/**
 * Book changes as operations, applied to books.json as it is at the head commit: a stock edit made in
 * the bot a second ago is not overwritten by an older copy the admin page holds.
 *   { op: "upsert", book, isNew }  { op: "delete", slug }  { op: "stock", slug, delta }
 */
async function saveBooks(env, body) {
  const ops = Array.isArray(body?.ops) ? body.ops.slice(0, 100) : [];
  if (!ops.length) throw new UserError("Нет изменений");
  const uploads = validateUploads(body.uploads);
  const r = await commit(env, commitMessage(ops), async (read) => {
    const [list, genres] = await Promise.all([read(FILES.books), read(FILES.genres)]);
    if (!Array.isArray(list)) throw new Error("books.json is not a list");
    const removed = [];
    for (const op of ops) {
      if (op?.op === "upsert") {
        const book = validateBook(op.book, genres);
        const i = list.findIndex((b) => b.slug === book.slug);
        if (op.isNew && i >= 0) throw new UserError(`Книга с адресом «${book.slug}» уже есть`);
        if (!op.isNew && i < 0) throw new UserError(`Книга «${book.title}» уже удалена`);
        if (i >= 0) list[i] = book; else list.unshift(book);
      } else if (op?.op === "delete") {
        const i = list.findIndex((b) => b.slug === op.slug);
        if (i >= 0) removed.push(...list.splice(i, 1));
      } else if (op?.op === "stock") {
        const b = list.find((x) => x.slug === op.slug);
        const d = Number(op.delta);
        if (b && Number.isInteger(d) && Math.abs(d) <= 100_000) b.stock = Math.max(0, (Number.isInteger(b.stock) ? b.stock : 0) + d);
      } else throw new UserError("Неизвестная операция");
    }
    const files = [{ path: FILES.books, json: list }, ...uploads];
    // a new cover only as the Telegram JPEG (Safari cannot write WebP): drop the old WebP copies,
    // so the site build makes them again from the new picture (scripts/make-thumbs.mjs)
    for (const u of uploads) {
      const m = /^public\/covers\/tg\/([a-z0-9-]+)\.jpg$/.exec(u.path);
      if (!m || uploads.some((x) => x.path === `public/covers/${m[1]}.webp`)) continue;
      files.push({ path: `public/covers/${m[1]}.webp`, remove: true }, { path: `public/covers/sm/${m[1]}.webp`, remove: true });
    }
    // a deleted book takes its cover and photos with it
    for (const b of removed) {
      if (list.some((x) => x.slug === b.slug)) continue;
      for (const p of [`covers/${b.slug}.webp`, `covers/sm/${b.slug}.webp`, `covers/tg/${b.slug}.jpg`, ...(b.photos ?? [])]) {
        if (!uploads.some((u) => u.path === `public/${p}`)) files.push({ path: `public/${p}`, remove: true });
      }
    }
    // the home page must not name a book that is gone: its place there gets another one, chosen as the site would
    const gone = removed.filter((b) => !list.some((x) => x.slug === b.slug)).map((b) => b.slug);
    let replaced = [];
    if (gone.length) {
      const home = await read(FILES.home);
      replaced = fixHome(home, list);
      if (replaced.length) files.push({ path: FILES.home, json: home });
    }
    return { files, result: { count: list.length, gone, replaced } };
  });
  if (r.ok && r.result?.gone?.length) await forgetBooks(env, r.result.gone);
  return r.ok ? { ok: true, sha: r.sha, replaced: r.result?.replaced ?? [] } : { ok: false, error: r.error };
}

const HOME_SPOTS = [
  { name: "Выбор магазина", get: (h) => h.bookOfWeek, set: (h, v) => { h.bookOfWeek = v; }, fits: (b) => b.tags?.includes("recommended") },
  { name: "Редкая", get: (h) => h.showcase?.rare, set: (h, v) => { h.showcase.rare = v; }, fits: (b) => b.rare },
  { name: "Хит", get: (h) => h.showcase?.hit, set: (h, v) => { h.showcase.hit = v; }, fits: (b) => b.tags?.includes("hit") },
  { name: "Новинка", get: (h) => h.showcase?.new, set: (h, v) => { h.showcase.new = v; }, fits: (b) => b.tags?.includes("new") },
];

/** Put another book where home.json names one that is not in the list; what changed, as «Редкая: «Название»». */
export function fixHome(home, list) {
  if (!home || typeof home !== "object" || !list.length) return [];
  home.showcase ??= {};
  const have = new Set(list.map((b) => b.slug));
  const used = new Set(HOME_SPOTS.map((s) => s.get(home)).filter((v) => have.has(v)));
  const out = [];
  for (const spot of HOME_SPOTS) {
    const cur = spot.get(home);
    if (cur == null || have.has(cur)) continue;
    const shown = (b) => !b.hidden && b.stock > 0 && !used.has(b.slug);
    const b = list.find((x) => shown(x) && spot.fits(x)) ?? list.find(shown) ?? list.find((x) => !used.has(x.slug)) ?? list[0];
    spot.set(home, b.slug);
    used.add(b.slug);
    out.push(`${spot.name}: «${b.title}»`);
  }
  return out;
}

/** A deleted book leaves nothing in the bot: no one waits for it, no queued edit, offer or message names it. */
async function forgetBooks(env, slugs) {
  const st = [];
  for (const slug of slugs) {
    st.push(
      env.DB.prepare("DELETE FROM subs WHERE slug = ?").bind(slug),
      env.DB.prepare("DELETE FROM edits WHERE slug = ?").bind(slug),
      env.DB.prepare("DELETE FROM want_hits WHERE slug = ?").bind(slug),
      env.DB.prepare("DELETE FROM outbox WHERE kind = 'arrival' AND ref = ?").bind(slug),
      env.DB.prepare("UPDATE posts SET status = 'skipped' WHERE slug = ? AND status = 'offered'").bind(slug),
    );
  }
  try { await env.DB.batch(st); } catch (e) { console.error("forget books", e?.stack || e); }
}

const done = (r) => (r.ok ? { ok: true, sha: r.sha } : { ok: false, error: r.error });

async function saveFile(env, body) {
  const file = String(body?.file ?? "");
  if (!["genres", "library", "home", "settings"].includes(file)) throw new UserError("Неизвестный раздел");
  const uploads = validateUploads(body.uploads);
  const names = { genres: "жанры", library: "библиотека", home: "витрина", settings: "настройки" };
  let moved = [];
  const r = await commit(env, `Админка: ${names[file]}`, async (read) => {
    let data;
    if (file === "genres") data = validateGenres(body.data, await read(FILES.books));
    if (file === "library") data = validateLibrary(body.data, await read(FILES.genres));
    if (file === "home") data = validateHome(body.data, await read(FILES.home), await read(FILES.books));
    if (file === "settings") {
      const cur = await read(FILES.settings);
      data = validateSettings(body.data, cur);
      moved = SENSITIVE.filter(([k]) => String(cur?.[k] ?? "") !== String(data[k] ?? "")).map(([k, name]) => `${name}: ${esc(String(data[k] || "—"))}`);
    }
    return { files: [{ path: FILES[file], json: data }, ...uploads] };
  });
  // where the orders and the customers go: a change is told to the owner, so a stolen session cannot do it unseen
  if (r.ok && moved.length && env.OWNER_CHAT_ID) {
    await send(env, env.OWNER_CHAT_ID, `<b>В настройках сайта изменено</b>\n${moved.join("\n")}\n\nЕсли это были не вы — нажмите /logout и верните прежнее в админке.`).catch(() => {});
  }
  return done(r);
}

const SENSITIVE = [["whatsapp", "WhatsApp для заказов"], ["telegramChannel", "Telegram-канал"], ["telegramBot", "Бот"], ["email", "Почта"]];

function commitMessage(ops) {
  const up = ops.filter((o) => o?.op === "upsert");
  const parts = [];
  const added = up.filter((o) => o.isNew).map((o) => o.book?.title);
  const changed = up.filter((o) => !o.isNew).map((o) => o.book?.title);
  if (added.length) parts.push(`новая книга «${String(added[0]).slice(0, 60)}»${added.length > 1 ? ` и ещё ${added.length - 1}` : ""}`);
  if (changed.length) parts.push(`правка «${String(changed[0]).slice(0, 60)}»${changed.length > 1 ? ` и ещё ${changed.length - 1}` : ""}`);
  const del = ops.filter((o) => o?.op === "delete").length;
  if (del) parts.push(`удалено книг: ${del}`);
  const st = ops.filter((o) => o?.op === "stock").length;
  if (st) parts.push(`остатки: ${st}`);
  return `Админка: ${parts.join(", ") || "книги"}`;
}
