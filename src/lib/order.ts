/**
 * Order logic shared by the cart (customer) and the order check page (owner).
 * There is no server: the order travels as a WhatsApp message written by the customer,
 * so nothing the browser sends can be trusted. Prices and stock always come from the catalog,
 * and the message carries a link with only slugs and quantities: the owner opens it and the
 * site recomputes the sum, so an edited price or total in the text shows up at once.
 */
import { rub, plural } from "./format";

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

/* ── the check link: /order/?n=KB-1226-7QX4&i=slug.2~slug.1&t=3300 ── */

export const encodeItems = (lines: OrderLine[]) => lines.map((l) => `${l.book.slug}.${l.qty}`).join("~");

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

export const checkUrl = (siteUrl: string, base: string, number: string, lines: OrderLine[], sum: number) =>
  `${siteUrl}${base}/order/?n=${encodeURIComponent(number)}&i=${encodeItems(lines)}&t=${sum}`;

/* ── the WhatsApp message ── */

export type Delivery = "post" | "ozon";
export const DELIVERY: Record<Delivery, { label: string; address: string; placeholder: string }> = {
  post: { label: "Почта России", address: "Адрес с индексом", placeholder: "450000, г. Уфа, ул. Ленина, д. 1, кв. 2" },
  ozon: { label: "Ozon, пункт выдачи", address: "Город и адрес пункта Ozon", placeholder: "г. Казань, ул. Баумана, 15 (пункт Ozon)" },
};

export type Customer = { name: string; phone: string; delivery: Delivery; address: string; comment: string };

/** Strip what could break the message layout: control and bidi-override chars (which can visually reorder text), runs of blank lines. */
export function clean(s: string, max: number) {
  return s
    .normalize("NFC")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}
/** Single-line fields lose WhatsApp markup (*bold* _italic_ ~strike~ `mono`), so a name cannot pose as a bold "Итого" line. */
const oneLine = (s: string, max: number) => clean(s, max).replace(/\s*\n\s*/g, ", ").replace(/[*_~`]/g, "");

/** +7 912 345-67-89, or null when it is not a phone number. */
export function normalizePhone(input: string) {
  let d = input.replace(/\D/g, "");
  if (d.length === 11 && (d[0] === "8" || d[0] === "7")) d = "7" + d.slice(1);
  else if (d.length === 10 && d[0] === "9") d = "7" + d;
  if (d.length === 11 && d[0] === "7") return `+7 ${d.slice(1, 4)} ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9)}`;
  if (d.length >= 10 && d.length <= 15 && input.trim().startsWith("+")) return `+${d}`; // other countries, as typed
  return null;
}

export function buildMessage(o: { number: string; lines: OrderLine[]; customer: Customer; checkLink: string }) {
  const { sum, count, unpriced } = totals(o.lines);
  const c = o.customer;
  const items = o.lines.map((l, i) => {
    const head = `${i + 1}. ${l.book.title}${l.book.author ? ` — ${l.book.author}` : ""}`;
    const price = l.book.price == null
      ? `   ${l.qty} шт., цена по запросу`
      : `   ${l.qty} × ${rub(l.book.price)}${l.qty > 1 ? ` = ${rub(l.book.price * l.qty)}` : ""}`;
    return `${head}\n${price}`;
  });
  const comment = clean(c.comment, LIMITS.comment);
  return [
    `Ассаляму алейкум! Хочу оформить заказ на сайте KHAS BOOK.`,
    ``,
    `*Заказ ${o.number}*`,
    ``,
    ...items,
    ``,
    `*Итого: ${rub(sum)}*${unpriced ? ` + ${unpriced} шт. по запросу` : ""} · ${count} ${plural(count, "книга", "книги", "книг")}`,
    `Доставка: ${DELIVERY[c.delivery].label}, стоимость подскажите, пожалуйста`,
    ``,
    `*Получатель*`,
    `${oneLine(c.name, LIMITS.name)}, ${normalizePhone(c.phone) ?? oneLine(c.phone, LIMITS.phone)}`,
    oneLine(c.address, LIMITS.address),
    ...(comment ? [``, `*Комментарий*`, comment] : []),
    ``,
    `Проверка заказа по ценам сайта:`,
    o.checkLink,
  ].join("\n");
}
