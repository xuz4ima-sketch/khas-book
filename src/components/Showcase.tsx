import CardLink from "./CardLink";
import Cover from "./Cover";
import { CardBuyButton } from "./BookActions";
import { showcase, showcaseLabel, stockState, type Book } from "@/lib/data";
import { rub } from "@/lib/format";

function Price({ book, className = "" }: { book: Book; className?: string }) {
  const low = stockState(book) === "low";
  return (
    <div className={`show-price ${className}`}>
      <span className="card-price">
        {book.price != null ? <>{rub(book.price)}{book.oldPrice && <s>{rub(book.oldPrice)}</s>}</> : <span className="na">Цена по запросу</span>}
      </span>
      {low && <span className="card-low">{book.stock === 1 ? "Последний экземпляр" : `Осталось ${book.stock}`}</span>}
    </div>
  );
}

/** Home showcase: the rare book large on the left, a hit, a new book and the shop's pick beside it. */
export default function Showcase() {
  const { main, side } = showcase();
  if (!main && !side.length) return null;
  return (
    <section className="section show" aria-labelledby="show-title">
      <div className="wrap">
        <div className="show-head reveal">
          <h2 className="section-title" id="show-title">Витрина</h2>
          <p className="show-intro">Редкая находка, хит продаж, новинка и книга, которую советуем мы.</p>
        </div>

        <div className="show-grid">
          {main && (
            <article className="card-book show-main reveal">
              <CardLink href={`/book/${main.book.slug}/`} className="show-main-link">
                <div className="show-main-stage">
                  <Cover slug={main.book.slug} title={main.book.title} sizes="(min-width: 900px) 300px, 56vw" />
                </div>
                <div className="show-main-body">
                  <span className="show-tag show-tag-rare">{showcaseLabel.rare}</span>
                  <h3 className="show-main-title">{main.book.title}</h3>
                  {main.book.author && <p className="show-author">{main.book.author}</p>}
                  {main.book.excerpt && <p className="show-excerpt">{main.book.excerpt}</p>}
                  {main.book.condition === "used" && <p className="show-cond">Б/у · состояние описано на странице книги</p>}
                </div>
              </CardLink>
              <div className="show-main-buy">
                <Price book={main.book} />
                <CardBuyButton slug={main.book.slug} title={main.book.title} price={main.book.price} stock={main.book.stock} />
              </div>
            </article>
          )}

          <div className="show-side">
            {side.map(({ kind, book }) => (
              <article key={book.slug} className="card-book show-item reveal">
                <CardLink href={`/book/${book.slug}/`} className="show-item-link">
                  <div className="show-item-cover"><Cover slug={book.slug} title={book.title} sizes="120px" /></div>
                  <div className="show-item-body">
                    <span className="show-tag">{showcaseLabel[kind]}</span>
                    <h3 className="show-item-title">{book.title}</h3>
                    {book.author && <p className="show-author">{book.author}</p>}
                    <Price book={book} className="show-price-in" />
                  </div>
                </CardLink>
                <div className="show-item-buy">
                  <Price book={book} />
                  <CardBuyButton slug={book.slug} title={book.title} price={book.price} stock={book.stock} />
                </div>
              </article>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
