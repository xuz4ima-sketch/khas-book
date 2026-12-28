"use client";
import type { Book, Genre, LibraryItem } from "@/lib/data";
import type { DeliveryMethod } from "@/lib/order";

/** The admin page talks only to the bot Worker (settings.botApi); the session token lives in this browser. */
const KEY = "khas:admin-session";

export class AuthError extends Error {}

export type Settings = {
  storeName: string; tagline: string; whatsapp: string; telegramChannel: string; telegramBot: string;
  email: string; siteUrl: string; operator: string; metrikaId: string; botApi: string; turnstileSiteKey: string;
  deliveries: DeliveryMethod[];
};
export type Home = {
  bookOfWeek: string; bookOfWeekNote: string;
  showcase: { rare: string; hit: string; new: string };
  shelves: { title: string; tag: string; href: string }[];
};
export type Content = { books: Book[]; genres: Genre[]; library: LibraryItem[]; home: Home; settings: Settings };

export type OrderItem = { slug: string; title: string; author: string; price: number | null; qty: number };
export type Order = {
  number: string; status: "new" | "confirmed" | "shipped" | "cancelled" | "confirming" | "cancelling";
  created: number; updated: number; items: OrderItem[]; sum: number; count: number; unpriced: number; client_sum: number | null;
  delivery: string; delivery_label: string; name: string | null; phone: string | null; address: string | null; comment: string | null;
  track: string | null; stock_taken: number; customer_linked: boolean; anonymized: number;
};
export type Summary = {
  sales: {
    week: { orders: number; revenue: number; books: number };
    month: { orders: number; revenue: number; books: number };
    open: { new: number; confirmed: number };
    top: { slug: string; title: string; qty: number }[];
  };
  waiting: Record<string, number>;
};
export type Upload = { path: string; base64: string };
export type BookOp = { op: "upsert"; book: Book; isNew: boolean } | { op: "delete"; slug: string } | { op: "stock"; slug: string; delta: number };

export class Api {
  constructor(readonly base: string) {}

  get session() { try { return localStorage.getItem(KEY) ?? ""; } catch { return ""; } }
  set session(v: string) { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch {} }

  async call<T>(path: string, init: { method?: string; body?: unknown; raw?: boolean } = {}): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, {
        method: init.method ?? (init.body ? "POST" : "GET"),
        headers: { ...(this.session && { Authorization: `Bearer ${this.session}` }), ...(init.body ? { "Content-Type": "application/json" } : {}) },
        body: init.body ? JSON.stringify(init.body) : undefined,
      });
    } catch {
      throw new Error("Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.");
    }
    if (res.status === 401) {
      this.session = "";
      const d = await res.json().catch(() => ({}));
      throw new AuthError(d.error ?? "Войдите заново");
    }
    if (init.raw) { if (!res.ok) throw new Error(`Ошибка ${res.status}`); return res as unknown as T; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      const err = new Error(data.error ?? `Ошибка ${res.status}`) as Error & { data?: unknown };
      err.data = data;
      throw err;
    }
    return data as T;
  }

  async login(token: string) {
    const r = await this.call<{ session: string }>("/api/admin/login", { body: { token } });
    this.session = r.session;
  }
  /** Login from the home screen app: a code to confirm in the bot, then the secret is traded for a session. */
  pair = () => this.call<{ code: string; secret: string; ttl: number }>("/api/admin/pair", { body: {} });
  async pairCheck(secret: string) {
    const r = await this.call<{ wait?: boolean; session?: string }>("/api/admin/pair/check", { body: { secret } });
    if (r.session) this.session = r.session;
    return !!r.session;
  }
  content = () => this.call<Content>("/api/admin/content");
  orders = (status: string) => this.call<{ orders: Order[] }>(`/api/admin/orders?status=${encodeURIComponent(status)}`).then((r) => r.orders);
  orderAction = (number: string, action: "confirm" | "ship" | "cancel", extra: { force?: boolean; track?: string } = {}) =>
    this.call<{ order: Order; note?: string }>(`/api/admin/orders/${number}`, { body: { action, ...extra } });
  summary = () => this.call<Summary>("/api/admin/summary");
  saveBooks = (ops: BookOp[], uploads: Upload[] = []) => this.call<{ sha: string; replaced?: string[] }>("/api/admin/books", { body: { ops, uploads } });
  saveFile = (file: "genres" | "library" | "home" | "settings", data: unknown, uploads: Upload[] = []) =>
    this.call<{ sha: string }>("/api/admin/file", { body: { file, data, uploads } });
  draft = (id: string) => this.call<{ draft: { id: string; status: string; title: string; author: string; price: number | null; stock: number } }>(`/api/admin/draft/${id}`).then((r) => r.draft);
  draftPhoto = async (id: string) => (await this.call<Response>(`/api/admin/draft/${id}/photo`, { raw: true })).blob();
  draftDone = (id: string) => this.call(`/api/admin/draft/${id}/done`, { body: {} });
  logout = () => this.call("/api/admin/logout", { body: {} });
}
