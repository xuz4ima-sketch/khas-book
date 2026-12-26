"use client";
import { useEffect, useRef, useState } from "react";
import { addToCart, cart, favorites, notifyList, setCartQty, toggleFavorite } from "@/lib/store";
import { goal } from "@/lib/metrika";
import { toast } from "@/lib/toast";
import { rub } from "@/lib/format";
import { tgNotifyLink, waLink } from "@/lib/links";
import { BellIcon, CartIcon, ChatIcon, CheckIcon, CloseIcon, HeartIcon, TelegramIcon } from "./Icons";
import { haptic } from "@/lib/haptic";

type Props = { slug: string; title: string; price: number | null; stock: number };

/** The heart: next to «В корзину» on the book page, and small in the corner of every catalog card. */
export function FavButton({ slug, title, className = "fav-btn" }: { slug: string; title: string; className?: string }) {
  const on = favorites.use().includes(slug);
  return (
    <button
      className={className}
      aria-pressed={on}
      aria-label={on ? "Убрать из избранного" : "Добавить в избранное"}
      onClick={() => {
        haptic(on ? 6 : 14);
        toggleFavorite(slug);
        toast(on ? { msg: "Убрано из избранного" } : { msg: `«${title}» в избранном`, href: "/favorites/", linkText: "Избранное" });
      }}
    >
      <HeartIcon />
    </button>
  );
}

export function AddToCartButton({ slug, title, stock, className = "btn btn-primary" }: Props & { className?: string }) {
  const inCart = cart.use().find((l) => l.slug === slug)?.qty ?? 0;
  const full = inCart >= stock;
  return (
    <button
      className={className}
      disabled={full}
      onClick={() => {
        haptic(12);
        addToCart(slug, 1, stock);
        goal("cart_add", { book: slug });
        toast({ msg: `«${title}» в корзине`, href: "/cart/", linkText: "Оформить" });
      }}
    >
      {!full && <CartIcon />}{full ? "Все экземпляры в корзине" : inCart ? `В корзину ещё (${inCart})` : "В корзину"}
    </button>
  );
}

/**
 * Compact buy control for catalog cards: "В корзину" when the book is not in the cart yet,
 * then a − n + stepper right on the card; − at one copy takes the book out of the cart.
 * Out of stock: "notify" instead.
 */
export function CardBuyButton({ slug, title, stock }: Props) {
  const inCart = cart.use().find((l) => l.slug === slug)?.qty ?? 0;
  if (stock <= 0) return <NotifyButton slug={slug} title={title} className="btn btn-card btn-card-ghost" short />;
  if (!inCart) {
    return (
      <button
        className="btn btn-card"
        aria-label={`Добавить «${title}» в корзину`}
        onClick={() => {
          haptic(12);
          addToCart(slug, 1, stock);
          toast({ msg: `«${title}» в корзине`, href: "/cart/", linkText: "Оформить" });
        }}
      >
        <CartIcon /><span className="btn-card-text">В корзину</span>
      </button>
    );
  }
  const full = inCart >= stock;
  return (
    <div className="card-qty" role="group" aria-label={`«${title}» в корзине`}>
      <button
        aria-label={inCart === 1 ? "Убрать из корзины" : "Меньше"}
        onClick={() => {
          haptic(inCart === 1 ? 14 : 6);
          setCartQty(slug, inCart - 1);
          if (inCart === 1) toast({ msg: `Убрали из корзины: «${title}»` });
        }}
      >
        −
      </button>
      <output aria-live="polite"><CheckIcon /><b>{inCart}</b><span> в корзине</span></output>
      <button
        aria-label="Больше"
        disabled={full}
        title={full ? "Больше экземпляров нет" : undefined}
        onClick={() => { haptic(8); setCartQty(slug, inCart + 1); }}
      >
        +
      </button>
    </div>
  );
}

/**
 * "Tell me when it comes": for a book that is out of stock, and also for one on the shelf now
 * (restock): then the bot writes when the next copies arrive.
 */
export function NotifyButton({ slug, title, className = "btn btn-primary", short = false, restock = false }: {
  slug: string; title: string; className?: string; short?: boolean; restock?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const subscribed = notifyList.use().includes(slug);

  const mark = (channel: "telegram" | "whatsapp") => {
    notifyList.set((l) => (l.includes(slug) ? l : [...l, slug]));
    goal("notify", { book: slug, channel, restock });
  };

  const label = subscribed
    ? (short ? "Сообщим" : restock ? "Сообщим о поступлении" : "Уведомление включено")
    : short ? "Сообщить" : restock ? "Сообщить о следующем поступлении" : "Сообщить о поступлении";

  return (
    <>
      <button className={className} onClick={() => setOpen(true)}>
        <BellIcon /> {label}
      </button>
      {open && (
        <Sheet onClose={() => setOpen(false)} label="Уведомление о поступлении">
          <h2>{restock ? "Сообщим о следующем поступлении" : "Сообщим, когда книга появится"}</h2>
          <p>
            {restock
              ? <>«{title}» сейчас есть в наличии. Когда придёт новая партия, пришлём сообщение с ценой и ссылкой на заказ.</>
              : <>«{title}» сейчас нет в наличии. Как только найдём экземпляр, сразу пришлём сообщение с ценой и ссылкой на заказ.</>}
          </p>
          <div className="sheet-actions">
            <a className="btn btn-primary" href={tgNotifyLink(slug)} target="_blank" rel="noopener" onClick={() => mark("telegram")}>
              <TelegramIcon /> Получать в Telegram
            </a>
            <a
              className="btn btn-ghost"
              href={waLink(restock
                ? `Здравствуйте! Сообщите, пожалуйста, о следующем поступлении книги «${title}».`
                : `Здравствуйте! Сообщите, пожалуйста, когда появится книга «${title}».`)}
              target="_blank" rel="noopener" onClick={() => mark("whatsapp")}
            >
              <ChatIcon /> Попросить в WhatsApp
            </a>
          </div>
          <p className="sheet-foot">В Telegram откроется бот: нажмите в нём «Запустить». Сообщение с ценой придёт само, как только книга {restock ? "поступит снова" : "появится"}. Отписаться — командой /stop.</p>
        </Sheet>
      )}
    </>
  );
}

export function Sheet({ children, onClose, label, className = "" }: { children: React.ReactNode; onClose: () => void; label: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prevFocus = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("a,button")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; prevFocus?.focus(); };
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`sheet ${className}`} role="dialog" aria-modal="true" aria-label={label} ref={ref} style={{ position: "relative" }}>
        <button className="icon-btn" onClick={onClose} aria-label="Закрыть" style={{ position: "absolute", top: 12, right: 12 }}><CloseIcon /></button>
        {children}
      </div>
    </div>
  );
}

/** Sticky bottom bar on phones, appears once the main buy button scrolls away. */
export function BuyBar({ slug, title, price, stock }: Props) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const target = document.getElementById("buybox");
    if (!target) return;
    document.body.classList.add("has-buybar");
    const io = new IntersectionObserver(([e]) => setShow(!e.isIntersecting && e.boundingClientRect.top < 0));
    io.observe(target);
    return () => { io.disconnect(); document.body.classList.remove("has-buybar"); };
  }, []);
  return (
    <div className="buybar" data-show={show} aria-hidden={!show}>
      {price != null && <span className="price">{rub(price)}</span>}
      {stock > 0
        ? <AddToCartButton slug={slug} title={title} price={price} stock={stock} />
        : <NotifyButton slug={slug} title={title} />}
    </div>
  );
}
