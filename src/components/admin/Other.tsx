"use client";
import { useEffect, useRef, useState } from "react";
import type { Genre, LibraryItem } from "@/lib/data";
import { rub, plural, totalDuration } from "@/lib/format";
import { slugify } from "@/lib/slug";
import { useAdmin, errText, SAVED, useBusy } from "./AdminApp";
import { F } from "./Books";
import { toBase64 } from "./image";
import type { Home, Settings, Summary, Upload } from "./api";

/* ───────────────────────── Сводка ───────────────────────── */

export function SummaryTab() {
  const { api, content } = useAdmin();
  const [s, setS] = useState<Summary | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api.summary().then(setS).catch((e) => setErr(errText(e))); }, [api]);
  if (err) return <p className="adm-alert">{err}</p>;
  if (!s) return <p className="adm-muted adm-pad">Считаю…</p>;
  const title = (slug: string) => content?.books.find((b) => b.slug === slug)?.title ?? slug;
  const low = (content?.books ?? []).filter((b) => !b.hidden && b.stock > 0 && b.stock <= 2);
  const waiting = Object.entries(s.waiting).sort((a, b) => b[1] - a[1]);
  const p = (n: number) => `${n} ${plural(n, "заказ", "заказа", "заказов")}`;
  return (
    <section className="adm-summary">
      <div className="adm-stats">
        <div className="adm-stat"><small>За 7 дней</small><b className="adm-num">{rub(s.sales.week.revenue)}</b><span>{p(s.sales.week.orders)} · {s.sales.week.books} {plural(s.sales.week.books, "книга", "книги", "книг")}</span></div>
        <div className="adm-stat"><small>За 30 дней</small><b className="adm-num">{rub(s.sales.month.revenue)}</b><span>{p(s.sales.month.orders)} · {s.sales.month.books} {plural(s.sales.month.books, "книга", "книги", "книг")}</span></div>
        <div className="adm-stat"><small>Ждут ответа</small><b className="adm-num">{s.sales.open.new}</b><span>новых · ещё {s.sales.open.confirmed} подтверждены, не отправлены</span></div>
      </div>
      <p className="adm-muted adm-small">Считаются подтверждённые и отправленные заказы, оформленные через сайт.</p>

      <h2 className="adm-h2">Чаще всего берут <small>за 90 дней</small></h2>
      {s.sales.top.length ? (
        <ol className="adm-rank">{s.sales.top.map((t) => <li key={t.slug}><span>{t.title}</span><b className="adm-num">{t.qty} шт.</b></li>)}</ol>
      ) : <p className="adm-empty">Пока нет продаж через сайт.</p>}

      <h2 className="adm-h2">Заканчиваются</h2>
      {low.length ? (
        <ol className="adm-rank">{low.map((b) => <li key={b.slug}><span>{b.title}</span><b className="adm-num is-low">{b.stock} шт.</b></li>)}</ol>
      ) : <p className="adm-empty">Ничего не заканчивается.</p>}

      <h2 className="adm-h2">Ждут поступления</h2>
      {waiting.length ? (
        <ol className="adm-rank">{waiting.map(([slug, n]) => <li key={slug}><span>{title(slug)}</span><b className="adm-num">{n} чел.</b></li>)}</ol>
      ) : <p className="adm-empty">Никто не ждёт: подписки появятся, когда покупатели нажмут «Сообщить о поступлении».</p>}
    </section>
  );
}

/* ───────────────────────── Витрина ───────────────────────── */

export function Showcase() {
  const { content, api, say, reload } = useAdmin();
  const [h, setH] = useState<Home | null>(content?.home ?? null);
  const [busy, run] = useBusy();
  useEffect(() => { if (content && !h) setH(content.home); }, [content, h]);
  if (!content || !h) return <p className="adm-muted adm-pad">Загружаю…</p>;
  const books = content.books.filter((b) => !b.hidden);
  const pick = (value: string, on: (v: string) => void) => (
    <select value={value} onChange={(e) => on(e.target.value)}>
      {books.map((b) => <option key={b.slug} value={b.slug}>{b.title}{b.stock <= 0 ? " (нет в наличии)" : ""}</option>)}
    </select>
  );
  const save = () => run(async () => {
    try { await api.saveFile("home", h); say(SAVED); await reload(); } catch (e) { say(errText(e), "err"); }
  });
  return (
    <section className="adm-form">
      <p className="adm-muted">Синий блок «Витрина» на главной: большая редкая книга слева и три поменьше справа.</p>
      <F label="Редкая книга (большая)">{pick(h.showcase.rare, (v) => setH({ ...h, showcase: { ...h.showcase, rare: v } }))}</F>
      <F label="Хит">{pick(h.showcase.hit, (v) => setH({ ...h, showcase: { ...h.showcase, hit: v } }))}</F>
      <F label="Новинка">{pick(h.showcase.new, (v) => setH({ ...h, showcase: { ...h.showcase, new: v } }))}</F>
      <F label="Выбор магазина">{pick(h.bookOfWeek, (v) => setH({ ...h, bookOfWeek: v }))}</F>
      <F label="Почему мы её выбрали" hint="до 400 знаков"><textarea rows={4} maxLength={400} value={h.bookOfWeekNote} onChange={(e) => setH({ ...h, bookOfWeekNote: e.target.value })} /></F>
      <div className="adm-keys"><button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "Сохраняю…" : "Сохранить витрину"}</button></div>
    </section>
  );
}

/* ───────────────────────── Библиотека ───────────────────────── */

const MAX_FILE = 20_000_000, MAX_SAVE = 24_000_000;
const TONES: { id: LibraryItem["tone"]; label: string }[] = [{ id: "blue", label: "Синяя" }, { id: "ink", label: "Тёмная" }, { id: "paper", label: "Светлая" }, { id: "gold", label: "Песочная" }];
type Pending = Record<string, Blob>; // public path → file to upload

export function Library() {
  const { content, api, say, reload } = useAdmin();
  const [items, setItems] = useState<LibraryItem[] | null>(content?.library ?? null);
  const [open, setOpen] = useState<string | null>(null);
  const [files, setFiles] = useState<Pending>({});
  const [busy, run] = useBusy();
  useEffect(() => { if (content && !items) setItems(content.library); }, [content, items]);
  if (!content || !items) return <p className="adm-muted adm-pad">Загружаю…</p>;

  const size = Object.values(files).reduce((s, f) => s + f.size, 0);
  const update = (slug: string, p: Partial<LibraryItem>) => setItems((l) => l!.map((x) => (x.slug === slug ? { ...x, ...p } as LibraryItem : x)));
  const add = (type: "pdf" | "audio") => {
    const base = type === "pdf" ? "kniga" : "audio";
    let slug = base, i = 2;
    while (items.some((x) => x.slug === slug)) slug = `${base}-${i++}`;
    const it: LibraryItem = type === "pdf"
      ? { slug, type, title: "", author: "", genre: content.genres[0]?.slug ?? "", pages: undefined, file: "", tone: "blue" }
      : { slug, type, title: "", author: "", genre: content.genres[0]?.slug ?? "", reader: "", chapters: [], tone: "blue" };
    setItems([it, ...items]);
    setOpen(slug);
  };
  const putFile = (path: string, f: File) => {
    if (f.size > MAX_FILE) { say(`Файл больше 20 МБ: ${f.name}. Сожмите его или разделите на части.`, "err"); return false; }
    if (size + f.size > MAX_SAVE) { say("За одно сохранение — до 24 МБ файлов. Сохраните и добавьте остальное.", "err"); return false; }
    setFiles((x) => ({ ...x, [path]: f }));
    return true;
  };
  const save = () => run(async () => {
    try {
      const uploads: Upload[] = [];
      for (const [path, f] of Object.entries(files)) uploads.push({ path, base64: await toBase64(f) });
      await api.saveFile("library", items, uploads);
      setFiles({});
      say(SAVED);
      await reload();
    } catch (e) { say(errText(e), "err"); }
  });

  return (
    <section className={Object.keys(files).length || items !== content.library ? "adm-has-bar" : ""}>
      <div className="adm-row">
        <button className="btn btn-ghost btn-sm" onClick={() => add("pdf")}>+ PDF</button>
        <button className="btn btn-ghost btn-sm" onClick={() => add("audio")}>+ Аудиокнига</button>
      </div>
      <p className="adm-muted adm-small">Файл — до 20 МБ, за одно сохранение — до 24 МБ. Длинную аудиокнигу загружайте по главам и сохраняйте после каждых двух-трёх.</p>
      <ul className="adm-lib">
        {items.map((it) => (
          <li key={it.slug} className="adm-card">
            <button className="adm-lib-head" onClick={() => setOpen(open === it.slug ? null : it.slug)} aria-expanded={open === it.slug}>
              <span><b>{it.title || "Без названия"}</b><small>{it.type === "pdf" ? `PDF${it.pages ? ` · ${it.pages} стр.` : ""}` : `Аудио · ${it.chapters?.length ?? 0} ${plural(it.chapters?.length ?? 0, "глава", "главы", "глав")}${it.chapters?.length ? ` · ${totalDuration(it.chapters.reduce((s, c) => s + c.duration, 0))}` : ""}`}</small></span>
              <span aria-hidden="true">{open === it.slug ? "−" : "+"}</span>
            </button>
            {open === it.slug && <LibraryForm it={it} genres={content.genres} files={files} onChange={(p) => update(it.slug, p)} putFile={putFile}
              onRemove={() => { if (confirm(`Убрать «${it.title || it.slug}» из библиотеки?`)) { setItems(items.filter((x) => x !== it)); setOpen(null); } }}
              onSlug={(slug) => { if (!items.some((x) => x.slug === slug)) { update(it.slug, { slug }); setOpen(slug); } }} />}
          </li>
        ))}
      </ul>
      {(Object.keys(files).length > 0 || items !== content.library) && (
        <div className="adm-bar">
          <span>{Object.keys(files).length ? `Файлов к загрузке: ${Object.keys(files).length} · ${(size / 1_000_000).toFixed(1)} МБ` : "Есть изменения"}</span>
          <button className="btn btn-ghost btn-sm" onClick={() => { setItems(content.library); setFiles({}); }}>Отменить</button>
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={save}>{busy ? "Загружаю…" : "Сохранить"}</button>
        </div>
      )}
    </section>
  );
}

function LibraryForm({ it, genres, files, onChange, putFile, onRemove, onSlug }: {
  it: LibraryItem; genres: Genre[]; files: Pending;
  onChange: (p: Partial<LibraryItem>) => void; putFile: (path: string, f: File) => boolean; onRemove: () => void; onSlug: (s: string) => void;
}) {
  const pdfInput = useRef<HTMLInputElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const isNew = !it.title && (it.type === "pdf" ? !it.file : !it.chapters?.length);
  const addChapter = (f: File) => {
    const ext = /\.m4a$/i.test(f.name) ? "m4a" : "mp3";
    const n = (it.chapters?.length ?? 0) + 1;
    const path = `library/audio/${it.slug}-${String(n).padStart(2, "0")}.${ext}`;
    if (!putFile(path, f)) return;
    const a = new Audio(URL.createObjectURL(f));
    const title = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, 120);
    a.onloadedmetadata = () => onChange({ chapters: [...(it.chapters ?? []), { title, file: path, duration: Math.round(a.duration || 0) }] });
    a.onerror = () => onChange({ chapters: [...(it.chapters ?? []), { title, file: path, duration: 0 }] });
  };
  return (
    <div className="adm-form adm-lib-form">
      <F label="Название"><input value={it.title} maxLength={200} onChange={(e) => onChange({ title: e.target.value })} onBlur={() => { if (isNew && it.title) onSlug(slugify(it.title) + (it.type === "audio" ? "-audio" : "")); }} /></F>
      <F label="Автор"><input value={it.author} maxLength={200} onChange={(e) => onChange({ author: e.target.value })} /></F>
      <div className="adm-grid2">
        <F label="Жанр"><select value={it.genre} onChange={(e) => onChange({ genre: e.target.value })}>{genres.map((g) => <option key={g.slug} value={g.slug}>{g.title}</option>)}</select></F>
        <F label="Цвет обложки"><select value={it.tone} onChange={(e) => onChange({ tone: e.target.value as LibraryItem["tone"] })}>{TONES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></F>
      </div>
      {it.type === "pdf" ? (
        <>
          <F label="Страниц"><input inputMode="numeric" value={it.pages ?? ""} onChange={(e) => onChange({ pages: e.target.value ? Number(e.target.value.replace(/\D/g, "")) : undefined })} /></F>
          <div className="adm-row">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => pdfInput.current?.click()}>{it.file ? "Заменить PDF" : "Загрузить PDF"}</button>
            <span className="adm-small adm-muted">{it.file ? (files[it.file] ? "новый файл выбран" : it.file.split("/").pop()) : "файл не выбран"}</span>
          </div>
          <input ref={pdfInput} type="file" accept="application/pdf" hidden onChange={(e) => {
            const f = e.target.files?.[0]; e.target.value = "";
            if (!f) return;
            const path = `library/${it.slug}.pdf`;
            if (putFile(path, f)) onChange({ file: path });
          }} />
        </>
      ) : (
        <>
          <F label="Чтец"><input value={it.reader ?? ""} maxLength={120} onChange={(e) => onChange({ reader: e.target.value })} placeholder="Чтец: …" /></F>
          <ol className="adm-chapters">
            {(it.chapters ?? []).map((c, i) => (
              <li key={c.file}>
                <input value={c.title} maxLength={120} aria-label={`Глава ${i + 1}`} onChange={(e) => onChange({ chapters: it.chapters!.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)) })} />
                <span className="adm-small adm-muted">{c.duration ? totalDuration(c.duration) : "—"}{files[c.file] ? " · новый" : ""}</span>
                <button type="button" aria-label="Убрать главу" onClick={() => onChange({ chapters: it.chapters!.filter((_, k) => k !== i) })}>×</button>
              </li>
            ))}
          </ol>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => audioInput.current?.click()}>+ Глава (MP3 или M4A)</button>
          <input ref={audioInput} type="file" accept="audio/mpeg,audio/mp4,.mp3,.m4a" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) addChapter(f); }} />
        </>
      )}
      <button type="button" className="btn btn-ghost btn-sm adm-danger" onClick={onRemove}>Убрать из библиотеки</button>
    </div>
  );
}

/* ───────────────────────── Настройки ───────────────────────── */

export function SettingsTab() {
  const { content, api, say, reload } = useAdmin();
  const [s, setS] = useState<Settings | null>(content?.settings ?? null);
  const [busy, run] = useBusy();
  useEffect(() => { if (content && !s) setS(content.settings); }, [content, s]);
  if (!content || !s) return <p className="adm-muted adm-pad">Загружаю…</p>;
  const set = (p: Partial<Settings>) => setS({ ...s, ...p });
  const setD = (id: string, p: Partial<Settings["deliveries"][number]>) => set({ deliveries: s.deliveries.map((d) => (d.id === id ? { ...d, ...p } : d)) });
  const save = () => run(async () => {
    try { await api.saveFile("settings", s); say(SAVED); await reload(); } catch (e) { say(errText(e), "err"); }
  });
  return (
    <section className="adm-form">
      <h2 className="adm-h2">Связь</h2>
      <F label="WhatsApp для заказов" hint="номер с кодом страны"><input inputMode="tel" value={s.whatsapp} onChange={(e) => set({ whatsapp: e.target.value })} /></F>
      <F label="Telegram-канал"><input value={s.telegramChannel} onChange={(e) => set({ telegramChannel: e.target.value })} placeholder="https://t.me/…" /></F>
      <F label="Бот" hint="имя без @"><input value={s.telegramBot} onChange={(e) => set({ telegramBot: e.target.value })} /></F>
      <F label="Почта" hint="необязательно"><input type="email" value={s.email} onChange={(e) => set({ email: e.target.value })} /></F>

      <h2 className="adm-h2">Способы доставки</h2>
      <p className="adm-muted adm-small">Выключенные не видны в корзине. «Поле адреса» пустое — значит, адрес не нужен (самовывоз).</p>
      <ul className="adm-deliv">
        {s.deliveries.map((d) => (
          <li key={d.id} className={`adm-card${d.enabled ? "" : " is-off"}`}>
            <label className="adm-switch">
              <input type="checkbox" checked={d.enabled} onChange={(e) => setD(d.id, { enabled: e.target.checked })} />
              <span>{d.label}</span>
            </label>
            {d.enabled && (
              <div className="adm-grid2">
                <F label="Название"><input value={d.label} maxLength={60} onChange={(e) => setD(d.id, { label: e.target.value })} /></F>
                <F label="Поле адреса"><input value={d.address} maxLength={80} onChange={(e) => setD(d.id, { address: e.target.value })} placeholder="не нужен" /></F>
                {d.address && <F label="Пример адреса"><input value={d.placeholder} maxLength={120} onChange={(e) => setD(d.id, { placeholder: e.target.value })} /></F>}
              </div>
            )}
          </li>
        ))}
      </ul>

      <h2 className="adm-h2">Магазин</h2>
      <F label="Подпись под логотипом"><input value={s.tagline} maxLength={120} onChange={(e) => set({ tagline: e.target.value })} /></F>
      <F label="Оператор персональных данных" hint="ФИО или ИП для политики"><input value={s.operator} maxLength={300} onChange={(e) => set({ operator: e.target.value })} /></F>
      <F label="Номер счётчика Яндекс.Метрики"><input inputMode="numeric" value={s.metrikaId} onChange={(e) => set({ metrikaId: e.target.value })} /></F>
      <div className="adm-keys"><button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "Сохраняю…" : "Сохранить настройки"}</button></div>
    </section>
  );
}

/* ───────────────────────── Жанры ───────────────────────── */

export function Genres() {
  const { content, api, say, reload } = useAdmin();
  const [list, setList] = useState<Genre[] | null>(content?.genres ?? null);
  const [name, setName] = useState("");
  const [busy, run] = useBusy();
  useEffect(() => { if (content && !list) setList(content.genres); }, [content, list]);
  if (!content || !list) return <p className="adm-muted adm-pad">Загружаю…</p>;
  const used = (slug: string) => content.books.filter((b) => b.genre === slug).length;
  const addGenre = () => {
    const title = name.trim();
    if (!title) return;
    let slug = slugify(title, 30), i = 2;
    while (list.some((g) => g.slug === slug)) slug = `${slugify(title, 27)}-${i++}`;
    setList([...list, { slug, title }]);
    setName("");
  };
  const save = () => run(async () => {
    try { await api.saveFile("genres", list); say(SAVED); await reload(); } catch (e) { say(errText(e), "err"); }
  });
  return (
    <section className="adm-form">
      <ul className="adm-genres">
        {list.map((g, i) => (
          <li key={g.slug}>
            <input value={g.title} maxLength={60} aria-label="Название жанра" onChange={(e) => setList(list.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)))} />
            <span className="adm-small adm-muted">{used(g.slug)} {plural(used(g.slug), "книга", "книги", "книг")}</span>
            <button type="button" disabled={used(g.slug) > 0} title={used(g.slug) ? "Сначала перенесите книги в другой жанр" : "Удалить"} aria-label="Удалить жанр" onClick={() => setList(list.filter((x) => x !== g))}>×</button>
          </li>
        ))}
      </ul>
      <form className="adm-row" onSubmit={(e) => { e.preventDefault(); addGenre(); }}>
        <input className="adm-search" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Новый жанр" aria-label="Новый жанр" />
        <button className="btn btn-ghost btn-sm">Добавить</button>
      </form>
      <div className="adm-keys"><button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "Сохраняю…" : "Сохранить жанры"}</button></div>
    </section>
  );
}
