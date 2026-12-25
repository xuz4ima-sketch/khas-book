import Link from "next/link";
import TCover from "@/components/TCover";
import Catalog from "@/components/Catalog";
import { toCard } from "@/components/BookCard";
import { ChatIcon, TelegramIcon } from "@/components/Icons";
import { ListenButton } from "@/components/MiniPlayer";
import { books, genres, home, library, settings } from "@/lib/data";
import { totalDuration } from "@/lib/format";
import { waLink } from "@/lib/links";
import { asset } from "@/lib/asset";

export default function HomePage() {
  const pdfs = library.filter((l) => l.type === "pdf").slice(0, 3);
  const audios = library.filter((l) => l.type === "audio").slice(0, 4);

  return (
    <>
      {/* ── Intro: first screen, one huge wordmark like the reference ── */}
      <section className="hero" aria-labelledby="hero-title" style={{ "--pattern": `url(${asset("pattern-girih.webp")})` } as React.CSSProperties}>
        <div className="hero-name">
          <p className="hero-eyebrow">Книжный магазин</p>
          <h1 className="hero-title" id="hero-title">KHAS BOOK</h1>
          <p className="hero-sub">Исламская литература</p>
        </div>
        <nav className="hero-social" aria-label="Мы в мессенджерах">
          <a href={settings.telegramChannel} target="_blank" rel="noopener" aria-label="Telegram-канал"><TelegramIcon /></a>
          <a href={waLink("Ассаляму алейкум!")} target="_blank" rel="noopener" aria-label="Написать в WhatsApp"><ChatIcon /></a>
        </nav>
        <a href="#catalog" className="hero-scroll"><span>Листайте</span><i aria-hidden="true" /></a>
      </section>

      <div className="wrap cat-intro" id="catalog">
        <h2 className="page-title">Исламские книги</h2>
      </div>
      <Catalog books={books.map(toCard)} genres={genres} weekSlug={home.bookOfWeek} />

      {/* ── Free library ── */}
      <section className="section lib" id="library" aria-labelledby="lib-title">
        <div className="wrap reveal">
          <h2 className="section-title" id="lib-title">Бесплатная библиотека</h2>
          <p className="lib-intro">Книги, которые можно читать и слушать прямо на сайте. Без регистрации — страница и место остановки запоминаются.</p>
          <div className="lib-grid">
            <div>
              <div className="lib-col-head">
                <h3>Читать онлайн</h3>
                <Link href="/library/?type=pdf">Все книги</Link>
              </div>
              <div className="lib-covers">
                {pdfs.map((p) => (
                  <Link key={p.slug} href={`/library/read/${p.slug}/`} className="card">
                    <TCover item={p} />
                    <div className="card-body">
                      <h4 className="card-title">{p.title}</h4>
                      <div className="card-author">{p.pages} стр.</div>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
            <div>
              <div className="lib-col-head">
                <h3>Слушать</h3>
                <Link href="/library/?type=audio">Все аудиокниги</Link>
              </div>
              <ul className="lib-list">
                {audios.map((a) => {
                  const total = a.chapters!.reduce((n, c) => n + c.duration, 0);
                  return (
                    <li key={a.slug} className="lib-row">
                      <TCover item={a} />
                      <div>
                        <Link href={`/library/listen/${a.slug}/`} className="lib-row-title">{a.title}</Link>
                        <div className="lib-row-meta">{a.author}, {totalDuration(total)}</div>
                      </div>
                      <ListenButton item={a} />
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* ── About ── */}
      <section className="section about-band" aria-labelledby="about-title">
        <div className="wrap about">
          <h2 className="about-lead" id="about-title">Проверенные книги, которые мы читаем сами</h2>
          <div>
            <div className="about-text">
              <p>KHAS BOOK — небольшой книжный магазин. Мы отбираем издания по акыде, хадисам, тафсиру и нраву, ищем редкие и закончившиеся тиражи и отправляем их по всей России.</p>
              <p>Если нужной книги нет в каталоге, напишите нам: часть редких экземпляров доступна под заказ.</p>
            </div>
            <dl className="facts">
              <div><dt>Доставка</dt><dd>Почта России и Ozon, по всей стране</dd></div>
              <div><dt>Заказ</dt><dd>Корзина на сайте, подтверждение в WhatsApp</dd></div>
              <div><dt>Оплата</dt><dd>Переводом или по СБП после подтверждения</dd></div>
            </dl>
            <p style={{ marginTop: 24 }}><Link href="/about/" className="link">Подробнее о магазине</Link></p>
          </div>
        </div>
      </section>
    </>
  );
}
