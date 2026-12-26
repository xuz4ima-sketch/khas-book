import type { Metadata } from "next";
import HomeButton from "@/components/HomeButton";
import Catalog from "@/components/Catalog";
import { toCard } from "@/components/BookCard";
import { books, genres, home } from "@/lib/data";

export const metadata: Metadata = {
  title: "Каталог исламских книг",
  description: "Все книги магазина: акыда, хадисы, тафсир, фикх, нрав. Фильтры по разделу, издательству и автору. Доставка по России.",
  alternates: { canonical: "/catalog/" },
};

export default function CatalogPage() {
  return (
    <>
      <div className="wrap cat-intro">
        <HomeButton />
        <h1 className="page-title">Каталог</h1>
      </div>
      <Catalog books={books.map(toCard)} genres={genres} weekSlug={home.bookOfWeek} />
    </>
  );
}
