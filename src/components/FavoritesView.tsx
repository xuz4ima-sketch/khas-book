"use client";
import Link from "next/link";
import HomeButton from "./HomeButton";
import { useEffect, useState } from "react";
import BookCard, { type CardBook } from "./BookCard";
import { favorites } from "@/lib/store";
import { plural } from "@/lib/format";

export default function FavoritesView({ books }: { books: CardBook[] }) {
  const fav = favorites.use();
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const bySlug = new Map(books.map((b) => [b.slug, b]));
  const list = (Array.isArray(fav) ? fav : []).map((s) => bySlug.get(s)).filter((b): b is CardBook => !!b);

  return (
    <div className="wrap page">
      <HomeButton />
      <div className="page-head">
        <h1 className="page-title">Избранное</h1>
        {ready && list.length > 0 && (
          <span className="page-count">{list.length} {plural(list.length, "книга", "книги", "книг")}</span>
        )}
      </div>
      {ready && (list.length ? (
        <div className="cat-grid">{list.map((b) => <BookCard key={b.slug} book={b} />)}</div>
      ) : (
        <div className="empty">
          <p>Здесь будут книги, отмеченные сердцем. Список хранится в этом браузере.</p>
          <Link href="/catalog/" className="btn btn-primary">Перейти в каталог</Link>
        </div>
      ))}
    </div>
  );
}
