import HomeButton from "@/components/HomeButton";
import type { Metadata } from "next";
import LibraryView from "@/components/LibraryView";
import { library } from "@/lib/data";

export const metadata: Metadata = {
  title: "Бесплатная библиотека: читать и слушать онлайн",
  description: "Исламские книги, которые можно бесплатно читать в PDF и слушать прямо на сайте, без регистрации. Место остановки запоминается.",
  alternates: { canonical: "/library/" },
};

export default function LibraryPage() {
  return (
    <>
      <section className="lib lib-head">
        <div className="wrap">
          <HomeButton dark />
          <h1 className="section-title">Бесплатная библиотека</h1>
          <p className="lib-intro">Книги, которые можно читать и слушать прямо на сайте. Без регистрации: страница и место остановки запоминаются в вашем браузере.</p>
        </div>
      </section>
      <LibraryView items={library} />
    </>
  );
}
