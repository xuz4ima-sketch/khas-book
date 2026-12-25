import Link from "next/link";
import BookCard, { type CardBook } from "./BookCard";

export default function Shelf({ title, href, linkText = "Все книги", books, id }: {
  title: string; href?: string; linkText?: string; books: CardBook[]; id?: string;
}) {
  if (!books.length) return null;
  return (
    <section className="section shelf-section reveal" aria-labelledby={id}>
      <div className="wrap">
        <div className="section-head">
          <h2 className="section-title" id={id}>{title}</h2>
          {href && <Link href={href} className="section-link">{linkText}</Link>}
        </div>
        <div className="shelf">
          {books.slice(0, 6).map((b) => (<BookCard key={b.slug} book={b} />))}
        </div>
      </div>
    </section>
  );
}
