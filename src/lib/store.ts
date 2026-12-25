"use client";
import { useSyncExternalStore } from "react";

/** Tiny localStorage-backed store shared across components and tabs. */
function createStore<T>(key: string, initial: T, valid: (v: unknown) => v is T) {
  let state: T = initial;
  let loaded = false;
  const listeners = new Set<() => void>();

  const load = () => {
    if (loaded || typeof window === "undefined") return;
    loaded = true;
    try {
      const raw = localStorage.getItem(key);
      const v: unknown = raw ? JSON.parse(raw) : initial;
      state = valid(v) ? v : initial; // a tampered or outdated value must not break every page
    } catch { state = initial; }
  };
  const emit = () => listeners.forEach((l) => l());
  const set = (next: T | ((prev: T) => T)) => {
    load();
    state = typeof next === "function" ? (next as (p: T) => T)(state) : next;
    try { localStorage.setItem(key, JSON.stringify(state)); } catch {}
    emit();
  };
  const subscribe = (l: () => void) => {
    listeners.add(l);
    const onStorage = (e: StorageEvent) => {
      if (e.key === key) { loaded = false; load(); emit(); }
    };
    window.addEventListener("storage", onStorage);
    return () => { listeners.delete(l); window.removeEventListener("storage", onStorage); };
  };
  const get = () => { load(); return state; };
  const use = () => useSyncExternalStore(subscribe, get, () => initial);
  return { use, set, get };
}

export type CartLine = { slug: string; qty: number };

const isCart = (v: unknown): v is CartLine[] =>
  Array.isArray(v) && v.length <= 100 &&
  v.every((l) => l && typeof l.slug === "string" && l.slug.length <= 80 && Number.isInteger(l.qty) && l.qty >= 1 && l.qty <= 999);
const isSlugList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= 500 && v.every((s) => typeof s === "string" && s.length <= 80);

export const cart = createStore<CartLine[]>("khas:cart", [], isCart);
export const favorites = createStore<string[]>("khas:favorites", [], isSlugList);
export const notifyList = createStore<string[]>("khas:notify", [], isSlugList);

export function addToCart(slug: string, qty = 1, max = 99) {
  cart.set((lines) => {
    const line = lines.find((l) => l.slug === slug);
    if (line) return lines.map((l) => (l.slug === slug ? { ...l, qty: Math.min(max, l.qty + qty) } : l));
    return [...lines, { slug, qty: Math.min(max, qty) }];
  });
}

/** Sets the quantity of a line; 0 or less takes the book out of the cart. */
export function setCartQty(slug: string, qty: number) {
  cart.set((lines) => (qty <= 0 ? lines.filter((l) => l.slug !== slug) : lines.map((l) => (l.slug === slug ? { ...l, qty } : l))));
}

export function toggleFavorite(slug: string) {
  favorites.set((f) => (f.includes(slug) ? f.filter((s) => s !== slug) : [slug, ...f]));
}
