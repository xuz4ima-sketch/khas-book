import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import BookGallery from "@/components/BookGallery";
import BackButton from "@/components/BackButton";
import Shelf from "@/components/Shelf";
import { AddToCartButton, BuyBar, FavButton, NotifyButton } from "@/components/BookActions";
import { ListenIcon, ReadIcon } from "@/components/Icons";
import { authorsOf, books, getBook, getGenre, getLibraryItem, gradeLabel, settings, shippingNames, similarBooks, stockState } from "@/lib/data";
import { toCard } from "@/components/BookCard";
import { plural, rub } from "@/lib/format";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { asset, coverSrc } from "@/lib/asset";

/** The cover for the card under a shared link: the JPEG copy made at build (WhatsApp skips WebP), else the WebP. */
const ogCover = (slug: string) =>
  existsSync(join(process.cwd(), "public", "covers", "og", `${slug}.jpg`)) ? asset(`covers/og/${slug}.jpg`) : coverSrc(slug);

export const dynamicParams = false;
export const generateStaticParams = () => books.map((b) => ({ slug: b.slug }));

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const b = getBook((await params).slug);
  if (!b) return {};
  const title = `${b.title}${b.author ? `, ${b.author}` : ""}`;
  const description = `${b.excerpt} ${b.price != null && b.stock > 0 ? `Цена ${b.price} ₽, доставка по России.` : "Сообщим о поступлении."}`;
  return {
    title,
    description,
    alternates: { canonical: `/book/${b.slug}/` },
    openGraph: { title, description, images: [{ url: ogCover(b.slug), width: 600, height: 850 }] },
  };
}

const STOCK_TEXT = {
  in: () => "В наличии",
  low: (n: number) => (n === 1 ? "Последний экземпляр" : `Осталось мало: ${n} ${plural(n, "экземпляр", "экземпляра", "экземпляров")}`),
  out: () => "Нет в наличии",
};

export default async function BookPage({ params }: Params) {
  const book = getBook((await params).slug);
  if (!book) notFound();

  const state = stockState(book);
  const genre = getGenre(book.genre);
  const read = getLibraryItem(book.library?.read);
  const listen = getLibraryItem(book.library?.listen);
  const similar = similarBooks(book).map(toCard);

  const specs: [string, string | number | null][] = [
    ["Автор", book.author || null],
    ["Издательство", book.publisher || null],
    ["Год издания", book.year],
    ["Страниц", book.pages],
    ["Переплёт", book.binding || null],
    ["Формат", book.format || null],
    ["Состояние", book.condition === "used" ? `Б/у, ${gradeLabel[book.conditionGrade ?? "good"]}` : "Новая"],
    ["Раздел", genre?.title ?? null],
  ];

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": ["Book", "Product"],
    name: book.title,
    ...(book.author && { author: book.author.split(", ").map((name) => ({ "@type": "Person", name })) }),
    ...(book.publisher && { publisher: { "@type": "Organization", name: book.publisher } }),
    ...(book.year && { datePublished: String(book.year) }),
    ...(book.pages && { numberOfPages: book.pages }),
    inLanguage: "ru",
    image: `${settings.siteUrl}${coverSrc(book.slug)}`,
    description: book.excerpt,
    ...(book.price != null && {
      offers: {
        "@type": "Offer",
        price: book.price,
        priceCurrency: "RUB",
        availability: state === "out" ? "https://schema.org/OutOfStock" : state === "low" ? "https://schema.org/LimitedAvailability" : "https://schema.org/InStock",
        itemCondition: book.condition === "used" ? "https://schema.org/UsedCondition" : "https://schema.org/NewCondition",
        url: `${settings.siteUrl}/book/${book.slug}/`,
      },
    }),
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <div className="wrap">
        <div className="page-top">
          <BackButton fallback={genre ? `/catalog/?genre=${genre.slug}` : "/catalog/"} />
        <nav className="crumbs" aria-label="Навигация">
          <Link href="/catalog/">Каталог</Link>
          <span aria-hidden>/</span>
          {genre && (<><Link href={`/catalog/?genre=${genre.slug}`}>{genre.title}</Link><span aria-hidden>/</span></>)}
          <span aria-current="page">{book.title}</span>
        </nav>
        </div>

        <article className="book" data-slug={book.slug}>
          <BookGallery slug={book.slug} title={book.title} photos={book.photos} out={state === "out"} />

          <div>
            {book.author && (
              <p className="book-author">
                {authorsOf(book.author).map((a, i) => (
                  <span key={a}>{i > 0 && ", "}<Link href={`/catalog/?author=${encodeURIComponent(a)}`}>{a}</Link></span>
                ))}
              </p>
            )}
            <h1 className="book-title">{book.title}</h1>
            {book.subtitle && <p className="book-subtitle">{book.subtitle}</p>}

            {(book.rare || book.condition === "used") && (
              <div className="book-marks">
                {book.rare && <span className="mark mark-rare">Редкое издание</span>}
                {book.condition === "used" && <span className="mark mark-used">Б/у, {gradeLabel[book.conditionGrade ?? "good"]}</span>}
              </div>
            )}

            <div className="buybox" id="buybox">
              <div className="price-row">
                {book.price != null ? (
                  <>
                    <span className="price-big">{rub(book.price)}</span>
                    {book.oldPrice && <s className="price-old">{rub(book.oldPrice)}</s>}
                  </>
                ) : (
                  <span className="price-na">Цена по запросу</span>
                )}
              </div>
              <span className={`stock stock-${state}`}>{STOCK_TEXT[state](book.stock)}</span>

              {book.condition === "used" && (
                <div className="condition">
                  <strong>Состояние экземпляра.</strong> {book.conditionNote}
                </div>
              )}

              <div className="buy-actions">
                {state === "out"
                  ? <NotifyButton slug={book.slug} title={book.title} />
                  : <AddToCartButton slug={book.slug} title={book.title} price={book.price} stock={book.stock} />}
                <FavButton slug={book.slug} title={book.title} />
              </div>
              <p className="buy-hint">
                {state === "out"
                  ? "Пришлём сообщение с ценой, как только книга появится."
                  : "Стоимость доставки сообщим в WhatsApp после оформления заказа."}
              </p>
              {state !== "out" && <NotifyButton slug={book.slug} title={book.title} className="restock-btn" restock />}

              {(read || listen) && (
                <div className="free">
                  <p>Эта книга есть в бесплатной библиотеке</p>
                  <div className="free-actions">
                    {read && <Link className="btn btn-outline" href={`/library/read/${read.slug}/`}><ReadIcon /> Читать</Link>}
                    {listen && <Link className="btn btn-outline" href={`/library/listen/${listen.slug}/`}><ListenIcon /> Слушать</Link>}
                  </div>
                </div>
              )}
            </div>

            <section className="book-section" aria-labelledby="about-book">
              <h2 id="about-book">О книге</h2>
              <div className="prose">
                {book.description.split("\n\n").map((p, i) => (<p key={i}>{p}</p>))}
              </div>
            </section>

            <section className="book-section" aria-labelledby="specs">
              <h2 id="specs">Характеристики</h2>
              <dl className="specs">
                {specs.filter(([, v]) => v != null && v !== "").map(([k, v]) => (
                  <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
                ))}
              </dl>
              <p className="delivery-note">
                Отправляем по всей стране: {shippingNames()}. <Link href="/delivery/" className="link">Доставка и оплата</Link>
              </p>
            </section>
          </div>
        </article>
      </div>

      <Shelf title="Похожие книги" books={similar} href={genre ? `/catalog/?genre=${genre.slug}` : "/catalog/"} linkText="Весь раздел" id="similar" />

      <BuyBar slug={book.slug} title={book.title} price={book.price} stock={book.stock} />
    </>
  );
}
