/** Small helpers shared by every module of the Worker. */

export const SLUG_RE = /^[a-z0-9-]{1,80}$/;
export const CHAT_RE = /^\d{1,20}$/;
export const now = () => Date.now();
export const DAY = 86_400_000;

export const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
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
