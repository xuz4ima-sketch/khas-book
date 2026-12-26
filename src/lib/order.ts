/**
 * Order logic shared by the cart (customer), the order check page and the bot Worker (bot/src/orders.js
 * imports this file directly, so keep it free of imports other than ./format.ts and of browser-only APIs).
 * Nothing the browser sends can be trusted: prices and stock always come from the catalog.
 */
import { rub, plural } from "./format.ts";

export type OrderBook = { slug: string; title: string; author: string; price: number | null; stock: number };
export type OrderLine = { book: OrderBook; qty: number };

export const LIMITS = { name: 80, phone: 24, address: 300, comment: 500, lines: 50 } as const;

/** Make any cart (possibly hand-edited in localStorage) safe: known in-stock books, integer qty in 1..stock. */
export function sanitizeLines(raw: unknown, catalog: OrderBook[]) {
  const bySlug = new Map(catalog.map((b) => [b.slug, b]));
  const lines: OrderLine[] = [];
  const dropped: string[] = [];
  if (!Array.isArray(raw)) return { lines, dropped };
  const seen = new Set<string>();
  for (const item of raw.slice(0, LIMITS.lines)) {
    if (!item || typeof item !== "object") continue;
    const slug = (item as { slug?: unknown }).slug;
    const qtyRaw = Number((item as { qty?: unknown }).qty);
    if (typeof slug !== "string" || seen.has(slug)) continue;
    seen.add(slug);
    const book = bySlug.get(slug);
    if (!book) continue;
    if (book.stock <= 0) { dropped.push(book.title); continue; }
    const qty = Number.isFinite(qtyRaw) ? Math.min(book.stock, Math.max(1, Math.floor(qtyRaw))) : 1;
    lines.push({ book, qty });
  }
  return { lines, dropped };
}

export function totals(lines: OrderLine[]) {
  let sum = 0, count = 0, unpriced = 0;
  for (const l of lines) {
    count += l.qty;
    if (l.book.price == null) unpriced += l.qty;
    else sum += l.book.price * l.qty;
  }
  return { sum, count, unpriced };
}

/** KB-1226-7QX4: date + 4 random chars. Only a handle to refer to the order in the chat. */
export function orderNumber(date = new Date()) {
  const abc = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"; // no 0/O, 1/I/L
  const rnd = new Uint32Array(4);
  crypto.getRandomValues(rnd);
  const tail = [...rnd].map((n) => abc[n % abc.length]).join("");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `KB-${mm}${dd}-${tail}`;
}
export const ORDER_NUMBER_RE = /^KB-\d{4}-[2-9A-HJKMNP-Z]{4}$/;

/* ── the old check link (/order/?n=…&i=slug.2~slug.1&t=3300): no longer sent, the page stays for old messages ── */

export function decodeItems(s: string) {
  return s
    .split("~")
    .slice(0, LIMITS.lines)
    .map((part) => {
      const m = /^([a-z0-9-]{1,80})\.(\d{1,3})$/.exec(part);
      return m ? { slug: m[1], qty: Number(m[2]) } : null;
    })
    .filter((x): x is { slug: string; qty: number } => x !== null);
}

/* ── delivery methods: content/settings.json → deliveries, switched on and off in the admin panel ── */

export type DeliveryMethod = {
  id: string;
  label: string;
  /** Label of the address field; empty when no address is needed (pickup). */
  address: string;
  placeholder: string;
  enabled: boolean;
};

export const needsAddress = (d: DeliveryMethod | undefined) => !!d && d.address.trim() !== "";

export type Customer = { name: string; phone: string; delivery: string; address: string; comment: string };

/** Strip what could break the message layout: control and bidi-override chars (which can visually reorder text), runs of blank lines. */
export function clean(s: string, max: number) {
  return String(s ?? "")
    .normalize("NFC")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}
/** Single-line fields lose WhatsApp markup (*bold* _italic_ ~strike~ `mono`), so a name cannot pose as a bold "Итого" line. */
export const oneLine = (s: string, max: number) => clean(s, max).replace(/\s*\n\s*/g, ", ").replace(/[*_~`]/g, "");

/** +7 912 345-67-89, or null when it is not a phone number. */
export function normalizePhone(input: string) {
  const raw = String(input ?? "");
  let d = raw.replace(/\D/g, "");
  if (d.length === 11 && (d[0] === "8" || d[0] === "7")) d = "7" + d.slice(1);
  else if (d.length === 10 && d[0] === "9") d = "7" + d;
  if (d.length === 11 && d[0] === "7") return `+7 ${d.slice(1, 4)} ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9)}`;
  if (d.length >= 10 && d.length <= 15 && raw.trim().startsWith("+")) return `+${d}`; // other countries, as typed
  return null;
}

export type CustomerErrors = Partial<Record<"name" | "phone" | "delivery" | "address", string>>;

/** The same checks on the site (to show the errors) and in the Worker (to refuse a forged order). */
export function validateCustomer(c: Customer, deliveries: DeliveryMethod[]): CustomerErrors {
  const e: CustomerErrors = {};
  const d = deliveries.find((x) => x.id === c.delivery && x.enabled);
  if (clean(c.name, LIMITS.name).length < 2) e.name = "Укажите имя";
  if (!normalizePhone(c.phone)) e.phone = "Номер в формате +7 900 000-00-00";
  if (!d) e.delivery = "Выберите способ доставки";
  else if (needsAddress(d) && clean(c.address, LIMITS.address).length < 8) e.address = `Укажите: ${d.address.toLowerCase()}`;
  return e;
}

/** The customer, cleaned: what is stored and sent. */
export function cleanCustomer(c: Customer, deliveries: DeliveryMethod[]) {
  const d = deliveries.find((x) => x.id === c.delivery);
  return {
    name: oneLine(c.name, LIMITS.name),
    phone: normalizePhone(c.phone) ?? oneLine(c.phone, LIMITS.phone),
    delivery: d?.id ?? "",
    deliveryLabel: d?.label ?? "",
    address: needsAddress(d) ? oneLine(c.address, LIMITS.address) : "",
    comment: clean(c.comment, LIMITS.comment),
  };
}

/* ── the WhatsApp message: short, in the customer's voice; the full order is already with the owner in Telegram ── */

export function buildMessage(o: { number: string; lines: OrderLine[]; customer: Customer; deliveries: DeliveryMethod[] }) {
  const { sum, count, unpriced } = totals(o.lines);
  const c = cleanCustomer(o.customer, o.deliveries);
  const items = o.lines.map((l, i) => {
    const price = l.book.price == null ? "цена по запросу" : `${l.qty} × ${rub(l.book.price)}`;
    return `${i + 1}. ${l.book.title} — ${l.book.price == null ? `${l.qty} шт., ${price}` : price}`;
  });
  return [
    `Ассаляму алейкум! Заказ с сайта KHAS BOOK`,
    `*Заказ ${o.number}*`,
    ...items,
    `*Итого: ${rub(sum)}*${unpriced ? ` + ${unpriced} шт. по запросу` : ""} · ${count} ${plural(count, "книга", "книги", "книг")}`,
    `Доставка: ${c.deliveryLabel}`,
    `${c.name}, ${c.phone}`,
    ...(c.address ? [c.address] : []),
    ...(c.comment ? [``, c.comment] : []),
  ].join("\n");
}
