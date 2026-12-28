/** Small helpers shared by every module of the Worker. */

export const SLUG_RE = /^[a-z0-9-]{1,80}$/;
export const CHAT_RE = /^\d{1,20}$/;
export const now = () => Date.now();
export const DAY = 86_400_000;

export const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Text a stranger wrote (an order's name, address, comment; a «Ищу книгу» request), escaped and with its links
 * made dead: Telegram turns «t.me/…» or «site.com» into a link even in an HTML message, and a link to the bot's
 * login inside the shop's own order card is a ready phishing bait. An invisible word joiner after the dot breaks it.
 */
export const plain = (s) => esc(s).replace(/([a-z0-9-])\.(?=[a-z]{2}|рф)/gi, "$1.\u2060").replace(/:\/\//g, ":\u2060//");

/**
 * Who is asking, for rate limits: the IP, hashed with a secret (no plain addresses are stored). An IPv6 address
 * counts by its /64 network: one home or one server owns all 2^64 addresses of it and could take a new one per request.
 */
export async function clientKey(env, request, prefix) {
  let ip = request.headers.get("CF-Connecting-IP") || "local";
  if (ip.includes(":")) {
    const [head, tail = ""] = ip.toLowerCase().split("::");
    const left = head ? head.split(":") : [], right = tail ? tail.split(":") : [];
    const full = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
    ip = `${full.slice(0, 4).map((h) => h.replace(/^0+(?=.)/, "")).join(":")}::/64`;
  }
  return `${prefix}:${(await sha256(`${env.WEBHOOK_SECRET}:${ip}`)).slice(0, 24)}`;
}

/** Fixed-window counter in D1: at most `max` hits per `windowMs`. */
export async function allow(env, key, max, windowMs) {
  const t = Date.now();
  const row = await env.DB.prepare(
    `INSERT INTO rate (key, n, reset) VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET n = CASE WHEN reset < ?3 THEN 1 ELSE n + 1 END, reset = CASE WHEN reset < ?3 THEN ?2 ELSE reset END
     RETURNING n`,
  ).bind(key, t + windowMs, t).first();
  return (row?.n ?? 1) <= max;
}

/** The device and the place of a request, for the owner to recognise a login: «iPhone · Safari, Москва, RU». */
export function deviceInfo(request) {
  const ua = String(request.headers.get("User-Agent") ?? "");
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android"
    : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /Linux/.test(ua) ? "Linux" : "";
  const browser = /YaBrowser/.test(ua) ? "Яндекс Браузер" : /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera"
    : /Firefox|FxiOS/.test(ua) ? "Firefox" : /Chrome|CriOS/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : "";
  const cf = request.cf ?? {};
  const place = [cf.city, cf.country].filter((x) => typeof x === "string" && x).join(", ");
  const device = [os, browser].filter(Boolean).join(" · ") || (ua ? "неизвестное устройство" : "без браузера (скрипт)");
  return { device: device.slice(0, 60), place: place.slice(0, 60) };
}
export const rub = (n) => `${new Intl.NumberFormat("ru-RU").format(n)} ₽`;
export function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}
export const books = (n) => `${n} ${plural(n, "книга", "книги", "книг")}`;
export const people = (n) => `${n} ${plural(n, "человек", "человека", "человек")}`;

/** Constant-time comparison, so a secret cannot be guessed byte by byte from response timing. */
export function safeEqual(a, b) {
  if (!a || !b) return false;
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** URL-safe random token. */
export function randomToken(bytes = 24) {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Short id from an alphabet without look-alike characters. */
export function shortId(n = 8) {
  const abc = "23456789abcdefghjkmnpqrstuvwxyz";
  const r = new Uint32Array(n);
  crypto.getRandomValues(r);
  return [...r].map((x) => abc[x % abc.length]).join("");
}

export async function sha256(s) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const siteUrl = (env) => String(env.SITE_URL || "").replace(/\/+$/, "");
export const siteButton = (env, text, path) => ({ inline_keyboard: [[{ text, url: `${siteUrl(env)}${path}` }]] });
export const isOwner = (env, chat) => !!env.OWNER_CHAT_ID && String(env.OWNER_CHAT_ID) === String(chat);

/** Digits of a phone number for wa.me links. */
export const waDigits = (phone) => String(phone ?? "").replace(/\D/g, "");

/** An error whose text is meant for the owner or the customer, not a crash. */
export class UserError extends Error {}

export function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function bytesToBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export const utf8ToBase64 = (s) => bytesToBase64(new TextEncoder().encode(s));
export const base64ToUtf8 = (b64) => new TextDecoder().decode(base64ToBytes(b64.replace(/\s+/g, "")));

/**
 * Pretty JSON close to how content/*.json is written by hand: an object or array goes on one line
 * when it fits, otherwise one entry per line. Keeps admin commits readable in git.
 */
export function formatJson(value, indent = "", width = 110) {
  const flat = JSON.stringify(value);
  if (value === null || typeof value !== "object") return flat;
  const inner = indent + "  ";
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    const oneLine = `[${value.map((v) => JSON.stringify(v)).join(", ")}]`;
    if (value.every((v) => v === null || typeof v !== "object") && indent.length + oneLine.length <= width) return oneLine;
    return `[\n${value.map((v) => inner + formatJson(v, inner, width)).join(",\n")}\n${indent}]`;
  }
  const keys = Object.keys(value).filter((k) => value[k] !== undefined);
  if (!keys.length) return "{}";
  const oneLine = `{ ${keys.map((k) => `${JSON.stringify(k)}: ${JSON.stringify(value[k])}`).join(", ")} }`;
  const nested = keys.some((k) => value[k] && typeof value[k] === "object" && Object.keys(value[k]).length > 0);
  if (!nested && indent.length + oneLine.length <= width && indent.length > 0) return oneLine;
  return `{\n${keys.map((k) => `${inner}${JSON.stringify(k)}: ${formatJson(value[k], inner, width)}`).join(",\n")}\n${indent}}`;
}

export { slugify } from "../../src/lib/slug.ts";
