/**
 * Admin login without a password: the owner writes /admin to the bot and gets a one-time link
 * (<site>/admin/#t=<token>). The admin page trades it for a session token kept in the browser for 30 days.
 * Only hashes are stored, so the sessions table alone does not let anyone in. /logout ends every session.
 */
import { randomToken, sha256 } from "./util.js";

export const LOGIN_TTL = 10 * 60_000;
export const SESSION_TTL = 30 * 86_400_000;

export async function createLogin(env, ttl = LOGIN_TTL) {
  const token = randomToken(24);
  const t = Date.now();
  await env.DB.prepare("INSERT INTO sessions (hash, kind, created, expires) VALUES (?, 'login', ?, ?)").bind(await sha256(token), t, t + ttl).run();
  return token;
}

export const loginUrl = (siteUrl, token, extra = "") => `${siteUrl}/admin/#t=${token}${extra}`;

/** One-time: the login row is deleted as it is used. Returns a session token or null. */
export async function exchange(env, token) {
  if (typeof token !== "string" || !/^[\w-]{20,64}$/.test(token)) return null;
  const t = Date.now();
  const row = await env.DB.prepare("DELETE FROM sessions WHERE hash = ? AND kind = 'login' RETURNING expires").bind(await sha256(token)).first();
  if (!row || row.expires < t) return null;
  const session = randomToken(32);
  await env.DB.prepare("INSERT INTO sessions (hash, kind, created, expires) VALUES (?, 'session', ?, ?)").bind(await sha256(session), t, t + SESSION_TTL).run();
  return session;
}

export async function checkSession(env, request) {
  const m = /^Bearer ([\w-]{20,64})$/.exec(request.headers.get("Authorization") ?? "");
  if (!m) return false;
  const row = await env.DB.prepare("SELECT expires FROM sessions WHERE hash = ? AND kind = 'session'").bind(await sha256(m[1])).first();
  return !!row && row.expires > Date.now();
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
