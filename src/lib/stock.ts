export type StockState = "in" | "low" | "out";
export const LOW_STOCK = 3;
export const stockState = (b: { stock: number }): StockState =>
  b.stock <= 0 ? "out" : b.stock <= LOW_STOCK ? "low" : "in";

/** "Ибн Баз, аль-Усаймин" -> ["Ибн Баз", "аль-Усаймин"] */
export const authorsOf = (author: string) => (author ? author.split(/\s*,\s*/).filter(Boolean) : []);
