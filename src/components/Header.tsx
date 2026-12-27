"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Logo from "./Logo";
import InstallButton from "./InstallButton";
import SearchOverlay from "./SearchOverlay";
import { CartIcon, CloseIcon, DotsGridIcon, HeartIcon, SearchIcon, TelegramIcon, WhatsAppIcon } from "./Icons";
import { cart, favorites } from "@/lib/store";
import { haptic } from "@/lib/haptic";
import { noteRoute } from "@/lib/nav";
import { tgNewsLink, waLink } from "@/lib/links";
import type { SearchDoc } from "@/lib/search";
import settings from "@content/settings.json"; // the JSON alone: lib/data would pull the whole catalog into the client bundle

/* full-screen menu, after the Arcan Decor site: big numbered lines that rise one by one */
const NAV = [
  { href: "/", label: "Главная" },
  { href: "/catalog/", label: "Каталог" },
  { href: "/catalog/?sort=new", label: "Новинки" },
  { href: "/library/", label: "Библиотека" },
  { href: "/favorites/", label: "Избранное" },
  { href: "/about/", label: "О нас" },
  { href: "/delivery/", label: "Доставка" },
  { href: "/contacts/", label: "Контакты" },
];

/* the one header row on wide screens: everything a visitor looks for, side by side */
const MAIN = [
  { href: "/catalog/", label: "Каталог" },
  { href: "/catalog/?sort=new", label: "Новинки" },
  { href: "/library/", label: "Библиотека" },
  { href: "/about/", label: "О нас" },
  { href: "/delivery/", label: "Доставка и оплата" },
];

const reduced = () => typeof window !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function Header({ docs }: { docs: SearchDoc[] }) {
  const pathname = usePathname();
  const router = useRouter();
  // "Новинки" shares the /catalog/ path, so only the bare catalog link marks the page
  const isCurrent = (href: string) => (href === "/" ? pathname === "/" : !href.includes("?") && pathname.startsWith(href));
  const [menu, setMenu] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [cartFx, setCartFx] = useState<"" | "drive" | "arrive" | "bump">("");
  const cartCount = cart.use().reduce((n, l) => n + l.qty, 0);
  const favCount = favorites.use().length;
  const menuBtn = useRef<HTMLButtonElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const prevCount = useRef<number | null>(null);
  const settled = useRef(false);
  const [dropFrom, setDropFrom] = useState(Infinity);

  useEffect(() => { setMenu(false); noteRoute(); }, [pathname]);

  // the cart drove off to the right on the way here: bring it back in from the left
  useEffect(() => {
    setCartFx((fx) => {
      if (fx !== "drive") return fx;
      window.scrollTo({ top: 0, behavior: "instant" });
      return "arrive";
    });
  }, [pathname]);

  // the saved cart arrives right after hydration: that is not "a book went in", so no jolt then
  useEffect(() => { const t = window.setTimeout(() => (settled.current = true), 600); return () => window.clearTimeout(t); }, []);

  // a book went into the cart: it falls into the basket and the cart gives a little jolt
  useEffect(() => {
    const prev = prevCount.current;
    prevCount.current = cartCount;
    if (prev === null || !settled.current) return;
    if (cartCount > prev) { setCartFx("bump"); setDropFrom(prev); }
    else setDropFrom(Infinity);
  }, [cartCount]);

  useEffect(() => {
    document.documentElement.classList.toggle("menu-open", menu);
    if (menu) closeBtn.current?.focus();
    return () => document.documentElement.classList.remove("menu-open");
  }, [menu]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && menu) { setMenu(false); menuBtn.current?.focus(); return; }
      const tag = (e.target as HTMLElement)?.tagName;
      if ((e.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA") || (e.key === "k" && (e.metaKey || e.ctrlKey))) {
        e.preventDefault(); setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu]);

  const goCart = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0 || pathname.startsWith("/cart/") || reduced()) return;
    e.preventDefault();
    // a burnout: the wheels spin on the spot in a cloud of smoke, then the cart shoots off — fast delivery
    haptic(28);
    setCartFx("drive");
    window.setTimeout(() => router.push("/cart/"), 600);
  };

  const closeMenu = () => { setMenu(false); menuBtn.current?.focus(); };

  return (
    <>
      <header className="header">
        <div className="wrap header-row">
          <div className="header-left">
            <button
              ref={menuBtn} className="icon-btn sq header-menu-btn" onClick={() => { haptic(); setMenu(true); }}
              aria-label="Открыть меню" aria-expanded={menu} aria-controls="site-menu"
            >
              <DotsGridIcon />
            </button>
            <button className="icon-btn sq header-search-mobile" onClick={() => setSearchOpen(true)} aria-label="Поиск"><SearchIcon /></button>
          </div>

          <Logo tagline={settings.tagline} />

          <nav className="header-nav" aria-label="Основное меню">
            {MAIN.map((n) => (
              <Link key={n.href} href={n.href} aria-current={isCurrent(n.href) ? "page" : undefined}>{n.label}</Link>
            ))}
          </nav>

          <div className="header-right">
            <button className="icon-btn sq header-search" onClick={() => setSearchOpen(true)} aria-label="Поиск по названию или автору"><SearchIcon /></button>
            <a href={settings.telegramChannel} target="_blank" rel="noopener" className="icon-btn sq header-tg" aria-label="Telegram-канал"><TelegramIcon /></a>
            <Link href="/favorites/" className="icon-btn sq" aria-label={`Избранное${favCount ? `: ${favCount}` : ""}`}>
              <HeartIcon />{favCount > 0 && <span className="count">{favCount}</span>}
            </Link>
            <Link
              href="/cart/" onClick={goCart}
              onAnimationEnd={(e) => { if (e.animationName === "cart-bump" || e.animationName === "cart-arrive") setCartFx(""); }}
              className={`icon-btn sq cart-btn${cartFx ? ` is-${cartFx}` : ""}`} aria-label={`Корзина${cartCount ? `: ${cartCount}` : ""}`}
            >
              <span className="cart-smoke" aria-hidden="true"><i /><i /><i /><i /><i /><i /></span>
              <span className="cart-ico"><CartIcon books={Math.min(cartCount, 5)} dropFrom={dropFrom} /></span>
              {cartCount > 0 && <span className="count">{cartCount}</span>}
            </Link>
          </div>
        </div>
      </header>

      <div
        className={`nav-overlay${menu ? " is-open" : ""}`} id="site-menu" role="dialog" aria-modal="true" aria-label="Меню"
        inert={!menu}
      >
        <div className="nav-in">
          <button ref={closeBtn} className="icon-btn nav-x" onClick={closeMenu} aria-label="Закрыть меню"><CloseIcon /></button>
          <nav className="nav-list" aria-label="Разделы сайта">
            {NAV.map((n, i) => (
              <Link
                key={n.href} href={n.href} style={{ "--i": i } as React.CSSProperties}
                aria-current={isCurrent(n.href) ? "page" : undefined} onClick={() => setMenu(false)}
              >
                <span className="nav-n">{String(i + 1).padStart(2, "0")}</span>{n.label}
              </Link>
            ))}
          </nav>
          <div className="nav-foot" style={{ "--i": NAV.length } as React.CSSProperties}>
            <a className="btn btn-light" href={waLink("Ассаляму алейкум!")} target="_blank" rel="noopener"><WhatsAppIcon /> WhatsApp</a>
            <a className="btn btn-glass" href={settings.telegramChannel} target="_blank" rel="noopener"><TelegramIcon /> Telegram</a>
            <a className="btn btn-glass" href={tgNewsLink()} target="_blank" rel="noopener"><TelegramIcon /> Новинки</a>
            <InstallButton className="btn btn-glass" />
            <span className="nav-note">{settings.tagline} · исламская литература</span>
          </div>
        </div>
      </div>

      {searchOpen && <SearchOverlay docs={docs} onClose={() => setSearchOpen(false)} />}
    </>
  );
}
