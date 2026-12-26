import CardLink from "./CardLink";
import Cover from "./Cover";
import { CardBuyButton, FavButton } from "./BookActions";
import type { Book } from "@/lib/data";
import { stockState } from "@/lib/stock";
import { rub } from "@/lib/format";

export type CardBook = Pick<
  Book,
  "slug" | "title" | "author" | "publisher" | "price" | "oldPrice" | "stock" | "condition" | "rare" | "genre" | "tags" | "year"
>;

export const toCard = (b: Book): CardBook => ({
  slug: b.slug, title: b.title, author: b.author, publisher: b.publisher, price: b.price, oldPrice: b.oldPrice,
  stock: b.stock, condition: b.condition, rare: b.rare, genre: b.genre, tags: b.tags, year: b.year,
});

export default function BookCard({ book, week = false }: { book: CardBook; week?: boolean }) {
  const state = stockState(book);
  const badges: { text: string; cls: string }[] = [];
  if (week) badges.push({ text: "Выбор магазина", cls: "badge-accent" });
  if (book.rare) badges.push({ text: "Редкое", cls: "badge-accent" });
  if (book.condition === "used") badges.push({ text: "Б/у", cls: "badge-light" });
  if (book.tags.includes("new")) badges.push({ text: "Новинка", cls: "" });
  else if (book.tags.includes("hit")) badges.push({ text: "Хит", cls: "" });

  return (
    <article className="card card-book">
      <CardLink href={`/book/${book.slug}/`} className="card-link">
        <div className="card-stage">
          <Cover slug={book.slug} title={book.title} out={state === "out"} />
          {badges.length > 0 && (
            <div className="card-badges">
              {badges.slice(0, 2).map((b) => (<span key={b.text} className={`badge ${b.cls}`}>{b.text}</span>))}
            </div>
          )}
        </div>
        <div className="card-body">
          <h3 className="card-title">{book.title}</h3>
          {book.author && <div className="card-author">{book.author}</div>}
        </div>
      </CardLink>
      {/* outside the link: a tap on the heart must not open the book */}
      <FavButton slug={book.slug} title={book.title} className="card-fav" />
      <div className="card-buy">
        <div className="card-price">
          {state === "out" ? (
            <span className="na">Нет в наличии</span>
          ) : book.price != null ? (
            <>
              {rub(book.price)}
              {book.oldPrice && <s>{rub(book.oldPrice)}</s>}
            </>
          ) : (
            <span className="na">Цена по запросу</span>
          )}
        </div>
        {state === "low" && <div className="card-low">{book.stock === 1 ? "Последний экземпляр" : `Осталось ${book.stock}`}</div>}
        <CardBuyButton slug={book.slug} title={book.title} price={book.price} stock={book.stock} />
      </div>
    </article>
  );
}
