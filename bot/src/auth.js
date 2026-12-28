/**
 * Admin login without a password, two ways:
 *  • a link: the owner writes /admin to the bot and gets a one-time link (<site>/admin/#t=<token>);
 *    the admin page trades it for a session token kept in that browser;
 *  • a pair, for the admin app on the home screen: an iPhone keeps its storage apart from Safari, so a link
 *    from the bot, which always opens in a browser, cannot log the app in. The app asks for a pair
 *    { code, secret }, opens the bot with /start a_<code>, the owner taps «Войти», and the app trades its
 *    secret for a session. The code is seen in the link and alone lets no one in; the secret stays on the device.
 * A session lives while it is used: each visit moves its end to SESSION_TTL from now, so the owner logs in once.
 * Only hashes are stored, so the sessions table alone does not let anyone in. /logout ends every session.
 * Against a lure (someone sends the owner a t.me/…?start=a_<code> link of their own): the prompt in the bot names
 * the device and the city that asked, and every new session is reported to the owner with /logout at hand.
 */
import { randomToken, sha256, shortId, DAY, esc, deviceInfo } from "./util.js";
import { send } from "./telegram.js";

export const LOGIN_TTL = 10 * 60_000;
export const PAIR_TTL = 10 * 60_000;
export const SESSION_TTL = 90 * DAY;
export const PAIR_RE = /^[2-9a-hjkmnp-z]{8}$/;
const TOKEN_RE = /^[\w-]{20,64}$/;

export async function createLogin(env, ttl = LOGIN_TTL) {
  const token = randomToken(24);
  const t = Date.now();
  await env.DB.prepare("INSERT INTO sessions (hash, kind, created, expires) VALUES (?, 'login', ?, ?)").bind(await sha256(token), t, t + ttl).run();
  return token;
}

export const loginUrl = (siteUrl, token, extra = "") => `${siteUrl}/admin/#t=${token}${extra}`;

async function newSession(env, request) {
  const session = randomToken(32), t = Date.now();
  await env.DB.prepare("INSERT INTO sessions (hash, kind, created, expires) VALUES (?, 'session', ?, ?)").bind(await sha256(session), t, t + SESSION_TTL).run();
  if (env.OWNER_CHAT_ID && request) {
    const { device, place } = deviceInfo(request);
    await send(env, env.OWNER_CHAT_ID, `Новый вход в админку: ${esc(device)}${place ? `, ${esc(place)}` : ""}.\nЕсли это были не вы — сразу нажмите /logout, это закроет админку на всех устройствах.`).catch(() => {});
  }
  return session;
}

const when = (t) => new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit" }).format(new Date(t));

/** One-time: the login row is deleted as it is used. Returns a session token or null. */
export async function exchange(env, token, request) {
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return null;
  const row = await env.DB.prepare("DELETE FROM sessions WHERE hash = ? AND kind = 'login' RETURNING expires").bind(await sha256(token)).first();
  if (!row || row.expires < Date.now()) return null;
  return newSession(env, request);
}

/* ── the pair ── */

export async function createPair(env, request) {
  const code = shortId(8), secret = randomToken(24), t = Date.now();
  await env.DB.prepare("INSERT INTO sessions (hash, kind, created, expires) VALUES (?, ?, ?, ?)").bind(await sha256(secret), `pair:${code}`, t, t + PAIR_TTL).run();
  // who asked, for the prompt in the bot (KV forgets it by itself)
  if (env.SUBS && request) await env.SUBS.put(`pairinfo:${code}`, JSON.stringify({ ...deviceInfo(request), t }), { expirationTtl: 900 });
  return { code, secret, ttl: PAIR_TTL }; // ttl, not the end time: the phone's clock may be off
}

/** Is this code waiting for the owner's «Войти»? Then { device, place, at }, else null. */
export async function pairWaiting(env, code) {
  if (!PAIR_RE.test(code)) return null;
  const row = await env.DB.prepare("SELECT created FROM sessions WHERE kind = ? AND expires > ?").bind(`pair:${code}`, Date.now()).first();
  if (!row) return null;
  let info = {};
  try { info = JSON.parse((await env.SUBS?.get(`pairinfo:${code}`)) || "{}") ?? {}; } catch { /* none */ }
  return { device: String(info.device ?? ""), place: String(info.place ?? ""), at: when(row.created) };
}

/** The owner's answer in the bot: yes lets the device in, no drops the pair. */
export async function answerPair(env, code, yes) {
  if (!PAIR_RE.test(code)) return false;
  const r = yes
    ? await env.DB.prepare("UPDATE sessions SET kind = ? WHERE kind = ? AND expires > ?").bind(`pair-ok:${code}`, `pair:${code}`, Date.now()).run()
    : await env.DB.prepare("DELETE FROM sessions WHERE kind = ?").bind(`pair:${code}`).run();
  return (r.meta?.changes ?? 0) > 0;
}

/** The device asks: { wait } until the owner answers, then { session } once; null when the pair is gone. */
export async function pairCheck(env, secret, request) {
  if (typeof secret !== "string" || !TOKEN_RE.test(secret)) return null;
  const hash = await sha256(secret);
  const row = await env.DB.prepare("SELECT kind, expires FROM sessions WHERE hash = ? AND kind LIKE 'pair%'").bind(hash).first();
  if (!row || row.expires < Date.now()) return null;
  if (row.kind.startsWith("pair:")) return { wait: true };
  const ok = await env.DB.prepare("DELETE FROM sessions WHERE hash = ? AND kind LIKE 'pair-ok:%' RETURNING expires").bind(hash).first();
  return ok ? { session: await newSession(env, request) } : null;
}

/* ── sessions ── */

export async function checkSession(env, request) {
  const m = /^Bearer ([\w-]{20,64})$/.exec(request.headers.get("Authorization") ?? "");
  if (!m) return false;
  const hash = await sha256(m[1]), t = Date.now();
  const row = await env.DB.prepare("SELECT expires FROM sessions WHERE hash = ? AND kind = 'session'").bind(hash).first();
  if (!row || row.expires <= t) return false;
  // in use: keep it alive (written at most once a day)
  if (row.expires < t + SESSION_TTL - DAY) await env.DB.prepare("UPDATE sessions SET expires = ? WHERE hash = ?").bind(t + SESSION_TTL, hash).run();
  return true;
}

export async function logoutAll(env) {
  const r = await env.DB.prepare("DELETE FROM sessions").run();
  return r.meta?.changes ?? 0;
}

export async function cleanupSessions(env) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE expires < ?").bind(Date.now()),
    env.DB.prepare("DELETE FROM states WHERE expires < ?").bind(Date.now()),
    env.DB.prepare("DELETE FROM rate WHERE reset < ?").bind(Date.now()),
    env.DB.prepare("DELETE FROM drafts WHERE status = 'done' AND created < ?").bind(Date.now() - 30 * 86_400_000),
  ]);
}
