/** Where the reader stopped: page of a PDF, chapter + second of an audiobook. Kept in this browser only. */
export type ReadProgress = { page: number; pages: number; at: number };
export type ListenProgress = { chapter: number; time: number; at: number };

const key = (kind: "read" | "listen", slug: string) => `khas:${kind}:${slug}`;

function load<T>(k: string, valid: (v: unknown) => v is T): T | null {
  try {
    const v = JSON.parse(localStorage.getItem(k) || "null");
    return valid(v) ? v : null;
  } catch { return null; }
}
const num = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

export const readProgress = {
  get: (slug: string) => load(key("read", slug), (v): v is ReadProgress =>
    !!v && typeof v === "object" && num((v as ReadProgress).page, 1, 1e5) && num((v as ReadProgress).pages, 1, 1e5)),
  set: (slug: string, p: Omit<ReadProgress, "at">) => {
    try { localStorage.setItem(key("read", slug), JSON.stringify({ ...p, at: Date.now() })); } catch {}
  },
};

export const listenProgress = {
  get: (slug: string) => load(key("listen", slug), (v): v is ListenProgress =>
    !!v && typeof v === "object" && num((v as ListenProgress).chapter, 0, 1e4) && num((v as ListenProgress).time, 0, 1e6)),
  set: (slug: string, p: Omit<ListenProgress, "at">) => {
    try { localStorage.setItem(key("listen", slug), JSON.stringify({ ...p, at: Date.now() })); } catch {}
  },
};
