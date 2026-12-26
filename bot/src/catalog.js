/**
 * Two views of the catalog:
 *  • loadStock: what the published site shows (<SITE_URL>/stock.json). Arrivals and new-book posts go by it,
 *    so a subscriber is only told when the book page really shows the book.
 *  • loadBooks: the source of truth, content/books.json on GitHub (falls back to stock.json without a token).
 *    Orders are priced and checked against it, so an admin edit counts at once, before the rebuild.
 * Both are input, not trusted code: only well-formed entries are kept.
 */
import { SLUG_RE, siteUrl } from "./util.js";
import { githubReady, readJson } from "./github.js";

function cleanBook(b) {
  if (!b || typeof b.slug !== "string" || !SLUG_RE.test(b.slug)) return null;
  return {
    slug: b.slug,
    title: String(b.title ?? b.slug).slice(0, 200),
    author: typeof b.author === "string" ? b.author.slice(0, 200) : "",
    price: Number.isFinite(b.price) && b.price >= 0 ? b.price : null,
    stock: Number.isInteger(b.stock) ? b.stock : 0,
    genre: typeof b.genre === "string" ? b.genre.slice(0, 40) : "",
    excerpt: typeof b.excerpt === "string" ? b.excerpt.slice(0, 300) : "",
    tgPhoto: typeof b.tgPhoto === "string" && /^[\w./-]{1,200}$/.test(b.tgPhoto) ? b.tgPhoto : "",
    hidden: b.hidden === true,
  };
}

export async function loadStock(env, fresh = false) {
  try {
    const res = await fetch(`${siteUrl(env)}/stock.json${fresh ? `?t=${Date.now()}` : ""}`, {
      headers: { Accept: "application/json" },
      cf: fresh ? { cacheTtl: 0 } : { cacheTtl: 60, cacheEverything: true },
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const text = await res.text();
    if (text.length > 2_000_000) return { ok: false, error: "stock.json is too large" };
    const data = JSON.parse(text);
    const books = new Map();
    for (const raw of Array.isArray(data?.books) ? data.books : []) {
      const b = cleanBook(raw);
      if (b) books.set(b.slug, b);
    }
    const genres = (Array.isArray(data?.genres) ? data.genres : [])
      .filter((g) => g && SLUG_RE.test(g.slug ?? "") && typeof g.title === "string")
      .map((g) => ({ slug: g.slug, title: g.title.slice(0, 60) }));
    return {
      ok: true, books, genres,
      build: typeof data?.build === "string" ? data.build.slice(0, 64) : "",
      deliveries: cleanDeliveries(data?.deliveries),
      whatsapp: typeof data?.whatsapp === "string" ? data.whatsapp.replace(/\D/g, "").slice(0, 15) : "",
    };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  }
}

export function cleanDeliveries(list) {
  return (Array.isArray(list) ? list : [])
    .filter((d) => d && /^[a-z0-9-]{1,30}$/.test(d.id ?? "") && typeof d.label === "string")
    .map((d) => ({
      id: d.id,
      label: d.label.slice(0, 60),
      address: typeof d.address === "string" ? d.address.slice(0, 80) : "",
      placeholder: typeof d.placeholder === "string" ? d.placeholder.slice(0, 120) : "",
      enabled: d.enabled !== false,
    }));
}

/** Books, delivery methods and the shop's WhatsApp, as they are in the repository right now. */
export async function loadBooks(env) {
  if (!githubReady(env)) return loadStock(env, true);
  try {
    const [data, settings] = await Promise.all([readJson(env, "content/books.json"), readJson(env, "content/settings.json")]);
    const books = new Map();
    for (const raw of Array.isArray(data) ? data : []) {
      const b = cleanBook(raw);
      if (b && !b.hidden) books.set(b.slug, b);
    }
    return {
      ok: true, books,
      deliveries: cleanDeliveries(settings?.deliveries),
      whatsapp: String(settings?.whatsapp ?? "").replace(/\D/g, "").slice(0, 15),
    };
  } catch (e) {
    const fallback = await loadStock(env, true);
    return fallback.ok ? fallback : { ok: false, error: String(e?.message || e).slice(0, 200) };
  }
}
