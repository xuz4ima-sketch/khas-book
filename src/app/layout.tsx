import type { Metadata, Viewport } from "next";
import { Montserrat, Oswald, Unbounded } from "next/font/google";
import "./globals.css";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import Toaster from "@/components/Toaster";
import RevealObserver from "@/components/RevealObserver";
import Metrika from "@/components/Metrika";
import MiniPlayer from "@/components/MiniPlayer";
import { books, library, settings } from "@/lib/data";
import type { SearchDoc } from "@/lib/search";
import { rub } from "@/lib/format";

// same pair as Bader Market: Oswald for headings, Montserrat for text and prices
const oswald = Oswald({ subsets: ["latin", "cyrillic"], weight: ["500", "600", "700"], variable: "--font-oswald", display: "swap" });
// extended display face: the KHAS BOOK wordmark and the full-screen menu lines (as on the Arcan Decor site)
const unbounded = Unbounded({ subsets: ["latin", "cyrillic"], weight: ["600", "800"], variable: "--font-wide", display: "swap" });
const montserrat = Montserrat({ subsets: ["latin", "cyrillic"], weight: ["400", "500", "600", "700"], variable: "--font-montserrat", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(settings.siteUrl),
  title: { default: "KHAS BOOK — исламские книги и бесплатная библиотека", template: "%s — KHAS BOOK" },
  description: "Магазин исламских книг с доставкой по России: акыда, хадисы, тафсир, фикх, редкие издания. Бесплатная библиотека: читать PDF и слушать аудиокниги онлайн.",
  openGraph: { type: "website", locale: "ru_RU", siteName: "KHAS BOOK" },
};

export const viewport: Viewport = { themeColor: "#203d4d", width: "device-width", initialScale: 1 };

const docs: SearchDoc[] = [
  ...books.map((b) => ({
    kind: "book" as const, slug: b.slug, title: b.title, author: b.author, href: `/book/${b.slug}/`,
    cover: `covers/${b.slug}.webp`, meta: b.stock > 0 && b.price != null ? rub(b.price) : "нет в наличии",
  })),
  ...library.map((l) => ({
    kind: l.type, slug: l.slug, title: l.title, author: l.author, tone: l.tone,
    href: l.type === "pdf" ? `/library/read/${l.slug}/` : `/library/listen/${l.slug}/`,
    meta: l.type === "pdf" ? "читать" : "слушать",
  })),
];

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru" data-scroll-behavior="smooth" className={`${oswald.variable} ${montserrat.variable} ${unbounded.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('js')" }} />
      </head>
      <body>
        <a href="#main" className="sr-only">Перейти к содержанию</a>
        <Header docs={docs} />
        <main id="main">{children}</main>
        <Footer />
        <MiniPlayer />
        <Toaster />
        <RevealObserver />
        <Metrika id={settings.metrikaId} />
      </body>
    </html>
  );
}
