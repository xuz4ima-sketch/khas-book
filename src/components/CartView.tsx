"use client";
import Link from "next/link";
import HomeButton from "./HomeButton";
import { useEffect, useMemo, useRef, useState } from "react";
import Cover from "./Cover";
import { CheckIcon, CloseIcon, TelegramIcon, WhatsAppIcon } from "./Icons";
import { cart } from "@/lib/store";
import { rub, plural } from "@/lib/format";
import { waLink } from "@/lib/links";
import { goal } from "@/lib/metrika";
import {
  buildMessage, LIMITS, needsAddress, normalizePhone, orderNumber, sanitizeLines, totals, validateCustomer,
  type Customer, type CustomerErrors, type DeliveryMethod, type OrderBook, type OrderLine,
} from "@/lib/order";

const LAST_KEY = "khas:last-order"; // sessionStorage: the sent order (it holds personal data, so it dies with the tab)

/** saved: the order reached the shop (the bot Worker) before WhatsApp was opened. */
type Sent = { number: string; text: string; link: string; track: string | null; saved: boolean };
type Errors = CustomerErrors & { consent?: string };
type Props = {
  catalog: OrderBook[];
  whatsapp: string;
  deliveries: DeliveryMethod[];
  botApi: string;
  botName: string;
  turnstileSiteKey: string;
};

type ServerOrder = { number: string; token: string; items: { slug: string; title: string; author: string; price: number | null; qty: number }[] };

export default function CartView({ catalog, whatsapp, deliveries, botApi, botName, turnstileSiteKey }: Props) {
  const raw = cart.use();
  const [ready, setReady] = useState(false);
  const { lines, dropped } = useMemo(() => sanitizeLines(raw, catalog), [raw, catalog]);
  const { sum, count, unpriced } = totals(lines);
  const [sent, setSent] = useState<Sent | null>(null);
  const [notice, setNotice] = useState("");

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

  /** Send the order to the shop first; if the shop's server cannot be reached, WhatsApp alone still works. */
  const submit = async (customer: Customer, captcha: () => Promise<string>): Promise<CustomerErrors | null> => {
    setNotice("");
    let server: ServerOrder | null = null;
    if (botApi) {
      try {
        const res = await fetch(`${botApi.replace(/\/+$/, "")}/api/order`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: lines.map((l) => ({ slug: l.book.slug, qty: l.qty })), customer, clientSum: sum, turnstile: turnstileSiteKey ? await captcha() : undefined }),
          signal: AbortSignal.timeout(15_000),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.number) server = data;
        else if (res.status === 400 && data.fields) return data.fields as CustomerErrors;
        else if (res.status === 409) {
          setNotice(`Пока вы оформляли, книги закончились${data.dropped?.length ? `: ${data.dropped.join(", ")}` : ""}. Обновите страницу или напишите нам в WhatsApp.`);
          return {};
        }
        // 429, 5xx, captcha: fall through to the WhatsApp-only order
      } catch { /* offline or the server is down: WhatsApp-only order */ }
    }

    const number = server?.number ?? orderNumber();
    const finalLines: OrderLine[] = server
      ? server.items.map((it) => ({ book: { slug: it.slug, title: it.title, author: it.author, price: it.price, stock: it.qty }, qty: it.qty }))
      : lines;
    const text = buildMessage({ number, lines: finalLines, customer, deliveries });
    const bot = botName.replace(/[^A-Za-z0-9_]/g, "");
    const s: Sent = {
      number, text, link: waLink(text, whatsapp), saved: !!server,
      track: server && bot ? `https://t.me/${bot}?start=${`o_${number}_${server.token}`.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64)}` : null,
    };
    // without a server call this is still the tap itself, so the browser lets WhatsApp open; after a request
    // some phones block it, and the next screen has a big key for that
    window.open(s.link, "_blank", "noopener");
    try { sessionStorage.setItem(LAST_KEY, JSON.stringify(s)); } catch {}
    goal("order", { order_price: totals(finalLines).sum, currency: "RUB" });
    cart.set([]);
    setSent(s);
    window.scrollTo({ top: 0 });
    return null;
  };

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
      {notice && <p className="notice" role="alert">{notice}</p>}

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
            deliveries={deliveries}
            online={!!botApi}
            turnstileSiteKey={botApi ? turnstileSiteKey : ""}
            onSubmit={submit}
            summary={(delivery) => (
              <div className="summary">
                <div className="summary-row"><span>{count} {plural(count, "книга", "книги", "книг")}</span><span>{rub(sum)}</span></div>
                {unpriced > 0 && <div className="summary-row muted"><span>Цена по запросу</span><span>{unpriced} шт.</span></div>}
                <div className="summary-row muted"><span>Доставка</span><span>{needsAddress(delivery) ? "сообщим в WhatsApp" : delivery?.label ?? ""}</span></div>
                <div className="summary-total"><span>Итого</span><span>{rub(sum)}</span></div>
              </div>
            )}
          />
      </div>
    </div>
  );
}

function OrderForm({ deliveries, online, turnstileSiteKey, onSubmit, summary }: {
  deliveries: DeliveryMethod[];
  online: boolean;
  turnstileSiteKey: string;
  onSubmit: (c: Customer, captcha: () => Promise<string>) => Promise<CustomerErrors | null>;
  summary: (d: DeliveryMethod | undefined) => React.ReactNode;
}) {
  const enabled = deliveries.filter((d) => d.enabled);
  const [c, setC] = useState<Customer>({ name: "", phone: "", delivery: enabled[0]?.id ?? "", address: "", comment: "" });
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [serverErrors, setServerErrors] = useState<Errors>({});
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const captcha = useTurnstile(turnstileSiteKey);
  const set = (patch: Partial<Customer>) => { setC((p) => ({ ...p, ...patch })); setServerErrors({}); };

  const validate = (): Errors => {
    const e: Errors = validateCustomer(c, deliveries);
    if (!consent) e.consent = "Нужно согласие на обработку данных";
    return e;
  };
  // after the first attempt, errors follow the input live, so a fixed field turns clean at once
  useEffect(() => { if (tried) setErrors(validate()); }, [c, consent, tried]); // eslint-disable-line react-hooks/exhaustive-deps

  const focusFirst = (e: Errors) => {
    const first = Object.keys(e)[0];
    if (first) formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    setTried(true);
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) { focusFirst(e); return; }
    setBusy(true);
    try {
      const fields = await onSubmit(c, captcha.get);
      if (fields) { setServerErrors(fields); focusFirst(fields); }
    } finally { setBusy(false); }
  };

  const shown: Errors = { ...serverErrors, ...errors };
  const d = deliveries.find((x) => x.id === c.delivery);
  return (
    <form className="order-form" onSubmit={submit} noValidate ref={formRef}>
      <h2 className="form-title">Оформление</h2>
      <p className="form-lead">Менеджер подтвердит наличие и в WhatsApp назовёт стоимость доставки, пришлёт реквизиты для оплаты по СБП.</p>

      <Field label="Имя" error={shown.name} id="f-name">
        <input id="f-name" name="name" autoComplete="name" maxLength={LIMITS.name} value={c.name} onChange={(e) => set({ name: e.target.value })} aria-invalid={!!shown.name} />
      </Field>
      <Field label="Телефон" error={shown.phone} id="f-phone">
        <input id="f-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={LIMITS.phone} placeholder="+7 900 000-00-00"
          value={c.phone} onChange={(e) => set({ phone: e.target.value })}
          onBlur={() => { const p = normalizePhone(c.phone); if (p) set({ phone: p }); }} aria-invalid={!!shown.phone} />
      </Field>

      <fieldset className="field">
        <legend>Доставка</legend>
        <div className="seg">
          {enabled.map((x) => (
            <label key={x.id} className="seg-opt">
              <input type="radio" name="delivery" value={x.id} checked={c.delivery === x.id} onChange={() => set({ delivery: x.id })} />
              <span>{x.label}</span>
            </label>
          ))}
        </div>
        {shown.delivery && <p className="field-error" role="alert">{shown.delivery}</p>}
      </fieldset>

      {needsAddress(d) ? (
        <Field label={d!.address} error={shown.address} id="f-address">
          <textarea id="f-address" name="address" rows={2} autoComplete="street-address" maxLength={LIMITS.address} placeholder={d!.placeholder}
            value={c.address} onChange={(e) => set({ address: e.target.value })} aria-invalid={!!shown.address} />
        </Field>
      ) : d ? (
        <p className="form-note form-note-left">Адрес, где забрать заказ, менеджер пришлёт в WhatsApp после подтверждения.</p>
      ) : null}
      <Field label="Комментарий" hint="необязательно" id="f-comment">
        <textarea id="f-comment" name="comment" rows={2} maxLength={LIMITS.comment} value={c.comment} onChange={(e) => set({ comment: e.target.value })} />
      </Field>

      {summary(d)}

      <label className="consent">
        <input type="checkbox" name="consent" checked={consent} onChange={(e) => setConsent(e.target.checked)} aria-invalid={!!shown.consent} />
        <span>Согласен на обработку персональных данных по <Link href="/privacy/" className="link" target="_blank">политике конфиденциальности</Link></span>
      </label>
      {shown.consent && <p className="field-error" role="alert">{shown.consent}</p>}
      {captcha.box}

      <button type="submit" className="btn btn-primary btn-wide" disabled={busy} aria-busy={busy}>
        <WhatsAppIcon /> {busy ? "Отправляем заказ…" : online ? "Оформить заказ" : "Отправить заказ в WhatsApp"}
      </button>
      <p className="form-note">
        {online
          ? "Заказ сразу получит менеджер магазина, а в WhatsApp откроется сообщение для разговора с ним."
          : "Данные никуда не сохраняются на сайте: они попадают только в ваше сообщение."}
      </p>
    </form>
  );
}

/* ── Cloudflare Turnstile, invisible: only when a site key is set ── */

type TurnstileApi = { render: (el: HTMLElement, o: Record<string, unknown>) => string; reset: (id: string) => void };

function useTurnstile(siteKey: string) {
  const el = useRef<HTMLDivElement>(null);
  const token = useRef("");
  const widget = useRef<string | null>(null);
  const waiters = useRef<((t: string) => void)[]>([]);

  useEffect(() => {
    if (!siteKey || !el.current) return;
    const w = window as unknown as { turnstile?: TurnstileApi };
    const render = () => {
      if (!w.turnstile || !el.current || widget.current) return;
      widget.current = w.turnstile.render(el.current, {
        sitekey: siteKey, appearance: "interaction-only", language: "ru",
        callback: (t: string) => { token.current = t; waiters.current.splice(0).forEach((f) => f(t)); },
        "expired-callback": () => { token.current = ""; },
      });
    };
    if (w.turnstile) { render(); return; }
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = render;
    document.head.appendChild(s);
  }, [siteKey]);

  const get = () => {
    if (!siteKey) return Promise.resolve("");
    const used = () => {
      const t = token.current;
      token.current = ""; // a token works once: get a new one for a second try
      const w = window as unknown as { turnstile?: TurnstileApi };
      if (widget.current && w.turnstile) w.turnstile.reset(widget.current);
      return t;
    };
    if (token.current) return Promise.resolve(used());
    return new Promise<string>((resolve) => {
      const timer = setTimeout(() => resolve(""), 6000);
      waiters.current.push(() => { clearTimeout(timer); resolve(used()); });
    });
  };
  return { get, box: siteKey ? <div ref={el} className="captcha" /> : null };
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
      <p className="sent-mark"><CheckIcon /> Заказ {sent.number}{sent.saved ? " принят" : ""}</p>
      <h1 className="page-title">{sent.saved ? "Заказ уже у менеджера" : "Осталось отправить сообщение"}</h1>
      <p className="sent-lead">
        {sent.saved
          ? "Мы получили заказ и проверим наличие. Отправьте сообщение в WhatsApp: там менеджер назовёт стоимость доставки и пришлёт реквизиты для оплаты по СБП."
          : "Мы открыли WhatsApp с готовым текстом заказа. Нажмите там «Отправить»: менеджер ответит, подтвердит наличие и назовёт стоимость доставки."}
      </p>
      <div className="sent-actions">
        <a className="btn btn-primary" href={sent.link} target="_blank" rel="noopener"><WhatsAppIcon /> {sent.saved ? "Написать в WhatsApp" : "Открыть WhatsApp ещё раз"}</a>
        {sent.track && <a className="btn btn-outline" href={sent.track} target="_blank" rel="noopener"><TelegramIcon /> Следить за заказом в Telegram</a>}
        <button className="btn btn-ghost" onClick={copy}>{copied ? <><CheckIcon /> Скопировано</> : "Скопировать текст"}</button>
      </div>
      {sent.track && <p className="sent-alt">В Telegram придёт сообщение, когда заказ подтвердят и когда отправят, с трек-номером.</p>}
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

