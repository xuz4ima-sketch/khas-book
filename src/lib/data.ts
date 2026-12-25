import booksJson from "@content/books.json";
import genresJson from "@content/genres.json";
import libraryJson from "@content/library.json";
import homeJson from "@content/home.json";
import settingsJson from "@content/settings.json";

export type Condition = "new" | "used";
export type ConditionGrade = "like-new" | "good" | "fair" | null;

export interface Book {
  slug: string;
  title: string;
  subtitle: string;
  author: string;
  publisher: string;
  year: number | null;
  pages: number | null;
  binding: string;
  format: string;
  price: number | null;
  oldPrice: number | null;
  stock: number;
  condition: Condition;
  conditionGrade: ConditionGrade;
  conditionNote: string;
  rare: boolean;
  genre: string;
  tags: string[];
  excerpt: string;
  description: string;
  photos: string[];
  library: { read: string | null; listen: string | null } | null;
  hidden?: boolean;
}

export interface Chapter { title: string; file: string; duration: number }
export interface LibraryItem {
  slug: string;
  type: "pdf" | "audio";
  title: string;
  author: string;
  genre: string;
  pages?: number;
  file?: string;
  reader?: string;
  chapters?: Chapter[];
  tone: "blue" | "ink" | "paper" | "gold";
}

export interface Genre { slug: string; title: string }

export const books = (booksJson as Book[]).filter((b) => !b.hidden);
export const genres = genresJson as Genre[];
export const library = libraryJson as LibraryItem[];
export const home = homeJson;
export const settings = settingsJson;

export const getBook = (slug: string) => books.find((b) => b.slug === slug);
export const getGenre = (slug: string) => genres.find((g) => g.slug === slug);
export const getLibraryItem = (slug: string | null | undefined) =>
  slug ? library.find((l) => l.slug === slug) : undefined;

export const booksByTag = (tag: string) => books.filter((b) => b.tags.includes(tag));

export const genreCounts = () =>
  genres
    .map((g) => ({ ...g, count: books.filter((b) => b.genre === g.slug).length }))
    .filter((g) => g.count > 0);

export function similarBooks(book: Book, n = 6) {
  const score = (b: Book) =>
    (b.genre === book.genre ? 3 : 0) +
    (b.author && b.author === book.author ? 4 : 0) +
    (b.publisher === book.publisher ? 1 : 0) +
    (b.stock > 0 ? 1 : 0);
  return books
    .filter((b) => b.slug !== book.slug)
    .map((b) => ({ b, s: score(b) }))
    .sort((x, y) => y.s - x.s)
    .slice(0, n)
    .map((x) => x.b);
}

export { type StockState, LOW_STOCK, stockState, authorsOf } from "./stock";

export const gradeLabel: Record<string, string> = {
  "like-new": "как новая",
  good: "хорошее состояние",
  fair: "удовлетворительное состояние",
};
