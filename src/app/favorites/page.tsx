import type { Metadata } from "next";
import FavoritesView from "@/components/FavoritesView";
import { toCard } from "@/components/BookCard";
import { books } from "@/lib/data";

export const metadata: Metadata = { title: "Избранное", robots: { index: false }, alternates: { canonical: "/favorites/" } };

export default function FavoritesPage() {
  return <FavoritesView books={books.map(toCard)} />;
}
