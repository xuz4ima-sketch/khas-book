/** Fuzzy search over titles and authors: tolerant to typos, ё/е, punctuation and wrong keyboard layout. */

export interface SearchDoc {
  kind: "book" | "pdf" | "audio";
  slug: string;
  title: string;
  author: string;
  href: string;
  cover?: string;
  tone?: string;
  meta?: string;
}

const EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,.`";
const RU = "йцукенгшщзхъфывапролджэячсмитьбюё";
const layoutMap = new Map([...EN].map((c, i) => [c, RU[i]]));

export const normalize = (s: string) =>
  s
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[‘’ʼ'`"«»“”()\-–—.,:;!?ﷺ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    // fold transliteration variants of Arabic names: Каййим = Кайим = Каим, Таймийя = Таймия, аль-Аскаляни = Аскалани
    .replace(/[ьъй]/g, "")
    .replace(/([а-яa-z])\1+/g, "$1");

const fromWrongLayout = (s: string) => [...s.toLowerCase()].map((c) => layoutMap.get(c) ?? c).join("");

/** Damerau–Levenshtein with early exit above `max`. */
function distance(a: string, b: string, max: number) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

const allowed = (len: number) => (len <= 2 ? 0 : len <= 5 ? 1 : 2);

/** How well one query token matches the best word of the field: 1 = exact/prefix, <1 = fuzzy, 0 = none. */
function tokenScore(q: string, words: string[]) {
  let best = 0;
  for (const w of words) {
    if (w === q) return 1;
    if (w.startsWith(q)) best = Math.max(best, 0.95);
    else if (w.includes(q) && q.length >= 3) best = Math.max(best, 0.8);
    else {
      const max = allowed(q.length);
      if (max === 0) continue;
      // compare with same-length prefix too, so partially typed words still match
      const dFull = distance(q, w, max);
      const dPref = w.length > q.length ? distance(q, w.slice(0, q.length), max) : dFull;
      const dd = Math.min(dFull, dPref);
      if (dd <= max) best = Math.max(best, 0.75 - dd * 0.15);
    }
  }
  return best;
}

function scoreDoc(tokens: string[], doc: SearchDoc) {
  const title = normalize(doc.title).split(" ");
  const author = normalize(doc.author).split(" ");
  let total = 0;
  for (const t of tokens) {
    const s = Math.max(tokenScore(t, title), tokenScore(t, author) * 0.9);
    if (s === 0) return 0; // every token must match something
    total += s;
  }
  return total / tokens.length;
}

export function search(docs: SearchDoc[], query: string, limit = 8) {
  const run = (q: string) => {
    const tokens = normalize(q).split(" ").filter(Boolean);
    if (!tokens.length) return [];
    return docs
      .map((d) => ({ d, s: scoreDoc(tokens, d) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .filter((x, _, arr) => x.s >= arr[0].s * 0.85) // drop far weaker fuzzy hits
      .slice(0, limit)
      .map((x) => x.d);
  };
  let res = run(query);
  if (res.length === 0 && /[a-z]/i.test(query)) res = run(fromWrongLayout(query));
  return res;
}
