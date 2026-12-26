"use client";
import Link from "next/link";
import HomeButton from "./HomeButton";
import { useEffect, useMemo, useRef, useState } from "react";
import Cover from "./Cover";
import { ChatIcon, CheckIcon, CloseIcon } from "./Icons";
import { cart } from "@/lib/store";
import { rub, plural } from "@/lib/format";
import { waLink } from "@/lib/links";
import { goal } from "@/lib/metrika";
import {
  buildMessage, checkUrl, clean, DELIVERY, LIMITS, normalizePhone, orderNumber, sanitizeLines, totals,
  type Customer, type Delivery, type OrderBook,
} from "@/lib/order";

const LAST_KEY = "khas:last-order"; // sessionStorage: the sent order (it holds personal data, so it dies with the tab)
const base = process.env.NEXT_PUBLIC_BASE_PATH || "";

type Sent = { number: string; text: string; link: string };
type Errors = Partial<Record<"name" | "phone" | "address" | "consent", string>>;

export default function CartView({ catalog, whatsapp, siteUrl }: { catalog: OrderBook[]; whatsapp: string; siteUrl: string }) {
  const raw = cart.use();
  const [ready, setReady] = useState(false);
  const { lines, dropped } = useMemo(() => sanitizeLines(raw, catalog), [raw, catalog]);
  const { sum, count, unpriced } = totals(lines);
  const [sent, setSent] = useState<Sent | null>(null);

  useEffect(() => {
    setReady(true);
    try { const s = sessionStorage.getItem(LAST_KEY); if (s) setSent(JSON.parse(s)); } catch {}
  }, []);

  // write the cleaned cart back, so a hand-edited or stale cart heals itself
  useEffect(() => {
    if (!ready) return;
    const norm = lines.map((l) => ({ slug: l.book.slug, qty: l.qty }));
    if (JSON.stringify(norm) !== JSON.stringify(raw)) cart.set(norm);
  }, [ready, lines, raw]);

  const setQty = (slug: string, qty: number) =>
    cart.set((ls) => ls.map((l) => (l.slug === slug ? { ...l, qty } : l)));
  const remove = (slug: string) => cart.set((ls) => ls.filter((l) => l.slug !== slug));

  if (!ready) return <div className="wrap page"><h1 className="page-title">Корзина</h1></div>;

  if (sent) return <SentView sent={sent} whatsapp={whatsapp} onNew={() => { sessionStorage.removeItem(LAST_KEY); setSent(null); }} />;

  if (!lines.length) {
    return (
      <div className="wrap page">
        <HomeButton />
        <h1 className="page-title">Корзина</h1>
        {dropped.length > 0 && <p className="notice">Закончились и убраны из корзины: {dropped.join(", ")}.</p>}
        <div className="empty">
          <p>В корзине пока пусто.</p>
          <Link href="/catalog/" className="btn btn-primary">Перейти в каталог</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="wrap page">
      <HomeButton />
      <h1 className="page-title">Корзина</h1>
      {dropped.length > 0 && <p className="notice">Закончились и убраны из корзины: {dropped.join(", ")}.</p>}

      <div className="checkout">
          <ul className="cart-list" aria-label="Книги в корзине">
            {lines.map(({ book, qty }) => (
              <li key={book.slug} className="cart-line">
                <Link href={`/book/${book.slug}/`} className="cart-cover" tabIndex={-1} aria-hidden="true">
                  <Cover slug={book.slug} title={book.title} sizes="72px" />
                </Link>
                <div className="cart-info">
                  <Link href={`/book/${book.slug}/`} className="cart-title">{book.title}</Link>
                  {book.author && <div className="cart-author">{book.author}</div>}
                  <div className="cart-controls">
                    <div className="qty" role="group" aria-label={`Количество: ${book.title}`}>
                      <button onClick={() => (qty > 1 ? setQty(book.slug, qty - 1) : remove(book.slug))} aria-label="Меньше">−</button>
                      <output aria-live="polite">{qty}</output>
                      <button onClick={() => setQty(book.slug, qty + 1)} disabled={qty >= book.stock} aria-label="Больше">+</button>
                    </div>
                    <button className="cart-remove" onClick={() => remove(book.slug)}>Удалить</button>
                  </div>
                  {qty >= book.stock && book.stock <= 3 && (
                    <div className="cart-max">{book.stock === 1 ? "Это последний экземпляр" : `В наличии только ${book.stock}`}</div>
                  )}
                </div>
                <div className="cart-price">
                  {book.price == null ? <span className="na">по запросу</span> : rub(book.price * qty)}
                  {book.price != null && qty > 1 && <small>{rub(book.price)} за шт.</small>}
                </div>
              </li>
            ))}
          </ul>

          <OrderForm
            onSubmit={(customer) => {
              const number = orderNumber();
              const link = checkUrl(siteUrl, base, number, lines, sum);
              const text = buildMessage({ number, lines, customer, checkLink: link });
              const s = { number, text, link: waLink(text, whatsapp) };
              window.open(s.link, "_blank", "noopener");
              try { sessionStorage.setItem(LAST_KEY, JSON.stringify(s)); } catch {}
              goal("order", { order_price: sum, currency: "RUB" });
              cart.set([]);
              setSent(s);
              window.scrollTo({ top: 0 });
            }}
            summary={
              <div className="summary">
                <div className="summary-row"><span>{count} {plural(count, "книга", "книги", "книг")}</span><span>{rub(sum)}</span></div>
                {unpriced > 0 && <div className="summary-row muted"><span>Цена по запросу</span><span>{unpriced} шт.</span></div>}
                <div className="summary-row muted"><span>Доставка</span><span>сообщим в WhatsApp</span></div>
                <div className="summary-total"><span>Итого</span><span>{rub(sum)}</span></div>
              </div>
            }
          />
      </div>
    </div>
  );
}

function OrderForm({ onSubmit, summary }: { onSubmit: (c: Customer) => void; summary: React.ReactNode }) {
  const [c, setC] = useState<Customer>({ name: "", phone: "", delivery: "post", address: "", comment: "" });
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [tried, setTried] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const set = (patch: Partial<Customer>) => setC((p) => ({ ...p, ...patch }));

  // after the first attempt, errors follow the input live, so a fixed field turns clean at once
  useEffect(() => { if (tried) setErrors(validate()); }, [c, consent, tried]); // eslint-disable-line react-hooks/exhaustive-deps

  const validate = (): Errors => {
    const e: Errors = {};
    if (clean(c.name, LIMITS.name).length < 2) e.name = "Укажите имя";
    if (!normalizePhone(c.phone)) e.phone = "Номер в формате +7 900 000-00-00";
    if (clean(c.address, LIMITS.address).length < 8) e.address = c.delivery === "post" ? "Укажите адрес с индексом" : "Укажите город и адрес пункта";
    if (!consent) e.consent = "Нужно согласие на обработку данных";
    return e;
  };

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    setTried(true);
    const e = validate();
    setErrors(e);
    const first = Object.keys(e)[0];
    if (first) { formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus(); return; }
    onSubmit(c);
  };

  const d = DELIVERY[c.delivery];
  return (
    <form className="order-form" onSubmit={submit} noValidate ref={formRef}>
      <h2 className="form-title">Оформление</h2>
      <p className="form-lead">Заказ уйдёт сообщением в WhatsApp. Менеджер подтвердит наличие, назовёт стоимость доставки и пришлёт реквизиты для оплаты по СБП.</p>

      <Field label="Имя" error={errors.name} id="f-name">
        <input id="f-name" name="name" autoComplete="name" maxLength={LIMITS.name} value={c.name} onChange={(e) => set({ name: e.target.value })} aria-invalid={!!errors.name} />
      </Field>
      <Field label="Телефон" error={errors.phone} id="f-phone">
        <input id="f-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={LIMITS.phone} placeholder="+7 900 000-00-00"
          value={c.phone} onChange={(e) => set({ phone: e.target.value })}
          onBlur={() => { const p = normalizePhone(c.phone); if (p) set({ phone: p }); }} aria-invalid={!!errors.phone} />
      </Field>

      <fieldset className="field">
        <legend>Доставка</legend>
        <div className="seg">
          {(Object.keys(DELIVERY) as Delivery[]).map((k) => (
            <label key={k} className="seg-opt">
              <input type="radio" name="delivery" value={k} checked={c.delivery === k} onChange={() => set({ delivery: k })} />
              <span>{DELIVERY[k].label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <Field label={d.address} error={errors.address} id="f-address">
        <textarea id="f-address" name="address" rows={2} autoComplete="street-address" maxLength={LIMITS.address} placeholder={d.placeholder}
          value={c.address} onChange={(e) => set({ address: e.target.value })} aria-invalid={!!errors.address} />
      </Field>
      <Field label="Комментарий" hint="необязательно" id="f-comment">
        <textarea id="f-comment" name="comment" rows={2} maxLength={LIMITS.comment} value={c.comment} onChange={(e) => set({ comment: e.target.value })} />
      </Field>

      {summary}

      <label className="consent">
        <input type="checkbox" name="consent" checked={consent} onChange={(e) => setConsent(e.target.checked)} aria-invalid={!!errors.consent} />
        <span>Согласен на обработку персональных данных по <Link href="/privacy/" className="link" target="_blank">политике конфиденциальности</Link></span>
      </label>
      {errors.consent && <p className="field-error" role="alert">{errors.consent}</p>}

      <button type="submit" className="btn btn-primary btn-wide"><ChatIcon /> Отправить заказ в WhatsApp</button>
      <p className="form-note">Данные никуда не сохраняются на сайте: они попадают только в ваше сообщение.</p>
    </form>
  );
}

function Field({ label, hint, error, id, children }: { label: string; hint?: string; error?: string; id: string; children: React.ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}{hint && <span className="field-hint"> · {hint}</span>}</label>
      {children}
      {error && <p className="field-error" role="alert">{error}</p>}
    </div>
  );
}

function SentView({ sent, whatsapp, onNew }: { sent: Sent; whatsapp: string; onNew: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(sent.text); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch {}
  };
  return (
    <div className="wrap page sent">
      <p className="sent-mark"><CheckIcon /> Заказ {sent.number}</p>
      <h1 className="page-title">Осталось отправить сообщение</h1>
      <p className="sent-lead">
        Мы открыли WhatsApp с готовым текстом заказа. Нажмите там «Отправить»: менеджер ответит, подтвердит наличие и назовёт стоимость доставки.
      </p>
      <div className="sent-actions">
        <a className="btn btn-primary" href={sent.link} target="_blank" rel="noopener"><ChatIcon /> Открыть WhatsApp ещё раз</a>
        <button className="btn btn-ghost" onClick={copy}>{copied ? <><CheckIcon /> Скопировано</> : "Скопировать текст"}</button>
      </div>
      <p className="sent-alt">
        WhatsApp не открылся? Скопируйте текст и отправьте его на номер <a className="link" href={`tel:+${whatsapp.replace(/\D/g, "")}`}>{normalizePhone("+" + whatsapp) ?? whatsapp}</a> в любом мессенджере.
      </p>
      <figure className="msg-preview">
        <figcaption>Текст сообщения</figcaption>
        <WaText text={sent.text} />
      </figure>
      <button className="btn btn-ghost sent-new" onClick={onNew}><CloseIcon /> Скрыть и вернуться к покупкам</button>
    </div>
  );
}

/** Renders the message the way WhatsApp will: *bold* lines, links as text. Plain React text, no HTML injection. */
export function WaText({ text }: { text: string }) {
  return (
    <div className="wa-text">
      {text.split("\n").map((line, i) => {
        const m = /^\*(.+?)\*(.*)$/.exec(line);
        return <p key={i}>{m ? <><strong>{m[1]}</strong>{m[2]}</> : line || "\u00A0"}</p>;
      })}
    </div>
  );
}
