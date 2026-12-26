import { Fragment } from "react";
import Link from "next/link";
import Catalog from "@/components/Catalog";
import LibraryRooms from "@/components/LibraryRooms";
import Showcase from "@/components/Showcase";
import { toCard } from "@/components/BookCard";
import { ArrowRightIcon, CardIcon, CartIcon, ChatIcon, TelegramIcon, TruckIcon } from "@/components/Icons";
import { books, genres, home, library, settings, shippingNames } from "@/lib/data";
import { waLink } from "@/lib/links";
import { asset } from "@/lib/asset";

/** Words that rise out of a mask one by one (the idea of the Bader Market headline). */
function Words({ text, accent, start = 0 }: { text: string; accent?: string; start?: number }) {
  return text.split(" ").map((w, i) => (
    <Fragment key={i}>
      {i > 0 && " "}
      <span className="w" aria-hidden="true">
        <span className={w === accent ? "accent" : undefined} style={{ "--d": `${start + i * 110}ms` } as React.CSSProperties}>{w}</span>
      </span>
    </Fragment>
  ));
}

const ABOUT_LEAD = "Проверенные книги, которые мы читаем сами";

export default function HomePage() {
  return (
    <>
      {/* ── Intro: first screen, one huge wordmark; the words rise into place ── */}
      <section className="hero" aria-labelledby="hero-title" style={{ "--callig": `url(${asset("hero-callig.webp")})`, "--callig-wide": `url(${asset("hero-callig-wide.webp")})` } as React.CSSProperties}>
        <div className="hero-main">
          <div className="hero-name">
            <p className="hero-eyebrow">Книжный магазин</p>
            <h1 className="hero-title" id="hero-title">
              {/* eslint-disable-next-line @next/next/no-img-element -- static export, no image optimizer */}
              <img className="hero-logo" src={asset("hero-logo.webp")} alt="KHAS BOOK" width={1135} height={346} fetchPriority="high" decoding="async" />
            </h1>
            <p className="hero-sub">Исламская литература</p>
          </div>
        </div>
        <a href="#catalog" className="hero-cta">Перейти в каталог<ArrowRightIcon /></a>
        <nav className="hero-social" aria-label="Мы в мессенджерах">
          <a href={settings.telegramChannel} target="_blank" rel="noopener" aria-label="Telegram-канал"><TelegramIcon /></a>
          <a href={waLink("Ассаляму алейкум!")} target="_blank" rel="noopener" aria-label="Написать в WhatsApp"><ChatIcon /></a>
        </nav>
        <a href="#about" className="hero-scroll"><span>Листайте</span><i aria-hidden="true" /></a>
      </section>

      {/* ── About: second, the heading opens word by word as it comes into view ── */}
      <section className="section about-band" id="about" aria-labelledby="about-title">
        <div className="wrap about">
          <div>
            <p className="about-eyebrow reveal">О нас · <strong>KHAS BOOK</strong></p>
            <h2 className="about-lead words reveal-words" id="about-title" aria-label={ABOUT_LEAD}><Words text={ABOUT_LEAD} accent="читаем" /></h2>
          </div>
          <div className="reveal">
            <div className="about-text">
              <p><strong className="brand-name">KHAS BOOK</strong> — небольшой книжный магазин. Мы отбираем издания по акыде, хадисам, тафсиру и нраву, ищем редкие и закончившиеся тиражи и отправляем их по всей России.</p>
              <p>Если нужной книги нет в каталоге, напишите нам: часть редких экземпляров доступна под заказ.</p>
            </div>
            <dl className="facts">
              <div><dt><span className="fact-ico" aria-hidden="true"><TruckIcon /></span><span className="fact-label">Доставка</span></dt><dd>{shippingNames()}, по всей стране</dd></div>
              <div><dt><span className="fact-ico" aria-hidden="true"><CartIcon /></span><span className="fact-label">Заказ</span></dt><dd>Корзина на сайте, разговор с менеджером в WhatsApp</dd></div>
              <div><dt><span className="fact-ico" aria-hidden="true"><CardIcon /></span><span className="fact-label">Оплата</span></dt><dd>Переводом или по СБП после подтверждения</dd></div>
            </dl>
            <Link href="/about/" className="btn btn-primary about-more">Подробнее о магазине<ArrowRightIcon /></Link>
          </div>
        </div>
      </section>

      {/* ── Showcase: the rare book large, a hit, a new book and the shop's pick beside it ── */}
      <Showcase />

      <div className="wrap cat-intro" id="catalog">
        <h2 className="page-title">Каталог книг</h2>
      </div>
      <Catalog books={books.map(toCard)} genres={genres} weekSlug={home.bookOfWeek} />

      {/* ── Free library: two white doors that open into full-screen rooms ── */}
      <section className="section lib" id="library" aria-labelledby="lib-title">
        <div className="wrap">
          <div className="lib-head-row reveal">
            <div>
              <h2 className="section-title" id="lib-title">Читальный зал</h2>
              <p className="lib-intro">Книги и аудиокниги бесплатно, прямо на сайте. Без регистрации: место, где вы остановились, запоминается.</p>
            </div>
            <Link href="/library/" className="btn btn-glass lib-all">Вся библиотека<ArrowRightIcon /></Link>
          </div>
          <LibraryRooms pdfs={library.filter((l) => l.type === "pdf")} audios={library.filter((l) => l.type === "audio")} />
        </div>
      </section>
    </>
  );
}
