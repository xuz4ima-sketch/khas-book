"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { CheckIcon } from "./Icons";
import { rub, plural } from "@/lib/format";
import { decodeItems, type OrderBook } from "@/lib/order";

type Row = { slug: string; qty: number; book?: OrderBook };

/**
 * For the owner: opens from the link at the bottom of a WhatsApp order and recomputes the order
 * from the catalog. Only slugs and quantities are read from the link, never prices.
 */
export default function OrderCheck({ catalog }: { catalog: OrderBook[] }) {
  const [data, setData] = useState<{ number: string; rows: Row[]; claimed: number | null } | null>(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const number = (p.get("n") ?? "").replace(/[^A-Z0-9-]/gi, "").slice(0, 20);
    const bySlug = new Map(catalog.map((b) => [b.slug, b]));
    const rows = decodeItems(p.get("i") ?? "").map((r) => ({ ...r, book: bySlug.get(r.slug) }));
    const t = p.get("t");
    setData({ number, rows, claimed: t && /^\d{1,9}$/.test(t) ? Number(t) : null });
  }, [catalog]);

  if (!data) return <div className="wrap page"><h1 className="page-title">Проверка заказа</h1></div>;

  if (!data.rows.length) {
    return (
      <div className="wrap page">
        <h1 className="page-title">Проверка заказа</h1>
        <p className="page-lead">Откройте эту страницу по ссылке из сообщения с заказом: она пересчитает заказ по ценам сайта.</p>
      </div>
    );
  }

  let sum = 0, count = 0;
  const issues: string[] = [];
  for (const r of data.rows) {
    count += r.qty;
    if (!r.book) { issues.push(`Книги «${r.slug}» нет в каталоге`); continue; }
    if (r.book.price != null) sum += r.book.price * r.qty;
    if (r.book.stock <= 0) issues.push(`«${r.book.title}» сейчас нет в наличии`);
    else if (r.qty > r.book.stock) issues.push(`«${r.book.title}»: заказано ${r.qty}, в наличии ${r.book.stock}`);
  }
  const match = data.claimed === sum;

  return (
    <div className="wrap page">
      <p className="sent-mark">Для менеджера</p>
      <h1 className="page-title">Заказ {data.number || "без номера"}</h1>
      <p className="page-lead">Состав заказа пересчитан по текущим ценам и остаткам сайта. Сравните с текстом сообщения.</p>

      <div className={match ? "verdict verdict-ok" : "verdict verdict-bad"} role="status">
        {data.claimed == null
          ? <>В ссылке нет суммы заказа. По ценам сайта: <strong>{rub(sum)}</strong>.</>
          : match
            ? <><CheckIcon /> Сумма в заказе совпадает с ценами сайта: <strong>{rub(sum)}</strong></>
            : <>Сумма не совпадает: в заказе <strong>{rub(data.claimed)}</strong>, по ценам сайта <strong>{rub(sum)}</strong>. Цены могли измениться после заказа, или текст правили вручную.</>}
      </div>

      {issues.length > 0 && (
        <ul className="issues">{issues.map((t) => <li key={t}>{t}</li>)}</ul>
      )}

      <table className="check-table">
        <thead><tr><th>Книга</th><th>Кол-во</th><th>Цена</th><th>Сумма</th><th>Остаток</th></tr></thead>
        <tbody>
          {data.rows.map((r) => (
            <tr key={r.slug}>
              <td>{r.book ? <Link href={`/book/${r.slug}/`} className="link">{r.book.title}</Link> : <span className="muted">{r.slug}</span>}</td>
              <td>{r.qty}</td>
              <td>{r.book?.price != null ? rub(r.book.price) : "—"}</td>
              <td>{r.book?.price != null ? rub(r.book.price * r.qty) : "—"}</td>
              <td className={r.book && r.qty > r.book.stock ? "low" : ""}>{r.book ? r.book.stock : "—"}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td>Итого</td><td>{count} {plural(count, "книга", "книги", "книг")}</td><td /><td>{rub(sum)}</td><td /></tr></tfoot>
      </table>
      <p className="form-note">После продажи уменьшите остаток книги в админке: на сайте он не меняется сам.</p>
    </div>
  );
}
