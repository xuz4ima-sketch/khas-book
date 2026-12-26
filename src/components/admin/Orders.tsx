"use client";
import { useCallback, useEffect, useState } from "react";
import { rub, plural } from "@/lib/format";
import { useAdmin, errText } from "./AdminApp";
import type { Order } from "./api";

const FILTERS = [
  { id: "open", label: "В работе" },
  { id: "new", label: "Новые" },
  { id: "confirmed", label: "Подтверждённые" },
  { id: "shipped", label: "Отправленные" },
  { id: "cancelled", label: "Отменённые" },
  { id: "all", label: "Все" },
];
export const STATUS: Record<Order["status"], string> = {
  new: "Новый", confirmed: "Подтверждён", shipped: "Отправлен", cancelled: "Отменён", confirming: "Подтверждается…", cancelling: "Отменяется…",
};
const when = (t: number) => new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(t));

export default function Orders() {
  const { api } = useAdmin();
  const [filter, setFilter] = useState("open");
  const [list, setList] = useState<Order[] | null>(null);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    setErr("");
    try { setList(await api.orders(filter)); } catch (e) { setErr(errText(e)); }
  }, [api, filter]);
  useEffect(() => { setList(null); load(); }, [load]);
  // new orders come in while the page is open: look again every 30 s while it is visible
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === "visible") load(); }, 30_000);
    return () => window.clearInterval(t);
  }, [load]);

  const replace = (o: Order) => setList((l) => l?.map((x) => (x.number === o.number ? o : x)) ?? null);

  return (
    <section>
      <div className="chips adm-chips">
        {FILTERS.map((f) => <button key={f.id} className="chip" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>)}
      </div>
      {err && <p className="adm-alert">{err} <button className="btn btn-ghost btn-sm" onClick={load}>Повторить</button></p>}
      {!list && !err && <p className="adm-muted adm-pad">Загружаю…</p>}
      {list && !list.length && <p className="adm-empty">{filter === "open" ? "Незакрытых заказов нет. Новый заказ придёт сюда и в Telegram." : "Таких заказов нет."}</p>}
      <div className="adm-list">
        {list?.map((o) => <OrderCard key={o.number} o={o} onChange={replace} />)}
      </div>
    </section>
  );
}

function OrderCard({ o, onChange }: { o: Order; onChange: (o: Order) => void }) {
  const { api, say, reload } = useAdmin();
  const [mode, setMode] = useState<"" | "ship" | "cancel">("");
  const [track, setTrack] = useState("");
  const [short, setShort] = useState("");
  const [busy, setBusy] = useState(false);

  const act = async (action: "confirm" | "ship" | "cancel", extra: { force?: boolean; track?: string } = {}) => {
    setBusy(true);
    try {
      const r = await api.orderAction(o.number, action, extra);
      onChange(r.order);
      if (action !== "ship") void reload(); // остатки в «Книгах» изменились
      setMode(""); setShort("");
      say(action === "confirm" ? "Заказ подтверждён, остатки на сайте уменьшены." : action === "ship" ? "Отмечен как отправленный." : "Заказ отменён.");
    } catch (e) {
      const d = (e as Error & { data?: { short?: string; order?: Order } }).data;
      if (d?.short) setShort(d.short);
      else say(errText(e), "err");
      if (d?.order) onChange(d.order);
    } finally { setBusy(false); }
  };

  const wa = (o.phone ?? "").replace(/\D/g, "");
  const hello = encodeURIComponent(`Ассаляму алейкум! Пишем по вашему заказу ${o.number} с сайта KHAS BOOK.`);
  return (
    <article className={`adm-card adm-order is-${o.status}`}>
      <header className="adm-order-head">
        <div>
          <h2 className="adm-order-n">{o.number}</h2>
          <p className="adm-muted adm-small">{when(o.created)}</p>
        </div>
        <span className={`adm-status is-${o.status}`}>{STATUS[o.status]}</span>
      </header>
      <ol className="adm-items">
        {o.items.map((it) => (
          <li key={it.slug}>
            <span>{it.title}{it.author ? <small> — {it.author}</small> : null}</span>
            <span className="adm-num">{it.price == null ? `${it.qty} шт., по запросу` : `${it.qty} × ${rub(it.price)}`}</span>
          </li>
        ))}
      </ol>
      <p className="adm-order-sum">
        <span>{o.count} {plural(o.count, "книга", "книги", "книг")}{o.unpriced ? ` · ${o.unpriced} по запросу` : ""}</span>
        <b className="adm-num">{rub(o.sum)}</b>
      </p>
      {o.client_sum != null && o.client_sum !== o.sum && <p className="adm-note">Покупателю на сайте показали {rub(o.client_sum)}: цены пересчитаны по каталогу.</p>}
      <dl className="adm-dl">
        <div><dt>Доставка</dt><dd>{o.delivery_label}</dd></div>
        {o.anonymized ? <div><dt>Покупатель</dt><dd className="adm-muted">данные стёрты через год</dd></div> : (
          <>
            <div><dt>Покупатель</dt><dd>{o.name}{o.phone ? <>, <a className="link" href={`tel:${o.phone.replace(/[^\d+]/g, "")}`}>{o.phone}</a></> : null}</dd></div>
            {o.address && <div><dt>Адрес</dt><dd>{o.address}</dd></div>}
            {o.comment && <div><dt>Комментарий</dt><dd className="adm-pre">{o.comment}</dd></div>}
          </>
        )}
        {o.track && <div><dt>Трек-номер</dt><dd><code>{o.track}</code></dd></div>}
        {o.customer_linked && <div><dt>Telegram</dt><dd>покупатель получает статусы сам</dd></div>}
      </dl>

      {short && (
        <div className="adm-warn">
          <p><b>Не хватает в остатке:</b></p>
          <p className="adm-pre">{short}</p>
          <div className="adm-keys">
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => act("confirm", { force: true })}>Подтвердить всё равно</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setShort("")}>Назад</button>
          </div>
        </div>
      )}

      {mode === "ship" && (
        <form className="adm-inline" onSubmit={(e) => { e.preventDefault(); act("ship", { track }); }}>
          <div className="field">
            <label htmlFor={`tr-${o.number}`}>Трек-номер <span className="field-hint">· необязательно</span></label>
            <input id={`tr-${o.number}`} value={track} maxLength={64} onChange={(e) => setTrack(e.target.value)} placeholder="RA123456789RU" autoComplete="off" />
          </div>
          <div className="adm-keys">
            <button className="btn btn-primary btn-sm" disabled={busy}>Отметить отправленным</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode("")}>Отмена</button>
          </div>
        </form>
      )}
      {mode === "cancel" && (
        <div className="adm-warn">
          <p>Отменить заказ {o.number}?{o.stock_taken ? " Книги вернутся в остаток." : ""}</p>
          <div className="adm-keys">
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => act("cancel")}>Да, отменить</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setMode("")}>Нет</button>
          </div>
        </div>
      )}

      {!mode && !short && (
        <div className="adm-keys">
          {o.status === "new" && <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => act("confirm")}>{busy ? "Подтверждаю…" : "Подтвердить"}</button>}
          {o.status === "confirmed" && <button className="btn btn-primary btn-sm" onClick={() => setMode("ship")}>Отправлен</button>}
          {wa.length >= 10 && <a className="btn btn-ghost btn-sm" href={`https://wa.me/${wa}?text=${hello}`} target="_blank" rel="noopener">WhatsApp</a>}
          {(o.status === "new" || o.status === "confirmed") && <button className="btn btn-ghost btn-sm" onClick={() => setMode("cancel")}>Отменить</button>}
        </div>
      )}
    </article>
  );
}
