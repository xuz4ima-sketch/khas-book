"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Book } from "@/lib/data";
import { rub } from "@/lib/format";
import { search } from "@/lib/search";
import { slugify } from "@/lib/slug";
import { useAdmin, errText, SAVED, useBusy } from "./AdminApp";
import CoverCrop from "./CoverCrop";
import { photoFile, toBase64, type CoverFiles } from "./image";
import type { Upload } from "./api";

const FILTERS = [
  { id: "all", label: "Все" },
  { id: "in", label: "В наличии" },
  { id: "out", label: "Нет в наличии" },
  { id: "rare", label: "Редкие" },
  { id: "used", label: "Б/у" },
  { id: "hidden", label: "Скрытые" },
] as const;
type Filter = (typeof FILTERS)[number]["id"];

export default function Books() {
  const { content, api, say, reload, draft, clearDraft, site } = useAdmin();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [delta, setDelta] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState<{ book: Book; isNew: boolean; draftPhoto?: Blob } | null>(null);
  const [busy, run] = useBusy();

  // a draft from the bot (photo + caption): open it as a new book, the photo straight in the corner crop
  useEffect(() => {
    if (!draft || !content || editing) return;
    (async () => {
      try {
        const d = await api.draft(draft);
        if (d.status === "done") { say("Этот черновик уже опубликован."); clearDraft(); return; }
        const photo = await api.draftPhoto(draft).catch(() => undefined);
        setEditing({ book: { ...emptyBook(content.genres[0]?.slug ?? ""), title: d.title, author: d.author, price: d.price, stock: d.stock, slug: uniqueSlug(d.title, content.books) }, isNew: true, draftPhoto: photo });
      } catch (e) { say(errText(e), "err"); clearDraft(); }
    })();
  }, [draft, content]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = useMemo(() => {
    if (!content) return [];
    let l = content.books;
    if (filter === "in") l = l.filter((b) => b.stock > 0);
    if (filter === "out") l = l.filter((b) => b.stock <= 0);
    if (filter === "rare") l = l.filter((b) => b.rare);
    if (filter === "used") l = l.filter((b) => b.condition === "used");
    if (filter === "hidden") l = l.filter((b) => b.hidden);
    if (q.trim()) {
      const found = search(l.map((b) => ({ kind: "book" as const, slug: b.slug, title: b.title, author: b.author, href: "" })), q, 50).map((d) => d.slug);
      l = found.map((s) => l.find((b) => b.slug === s)!).filter(Boolean);
    }
    return l;
  }, [content, filter, q]);

  if (!content) return <p className="adm-muted adm-pad">Загружаю каталог…</p>;
  if (editing) {
    return (
      <BookEditor
        key={editing.book.slug}
        initial={editing.book} isNew={editing.isNew} draftPhoto={editing.draftPhoto}
        onClose={() => { setEditing(null); if (draft) clearDraft(); }}
        onSaved={async () => { if (draft) { await api.draftDone(draft).catch(() => {}); clearDraft(); } setEditing(null); await reload(); }}
      />
    );
  }

  const changes = Object.entries(delta).filter(([, d]) => d !== 0);
  const saveStock = () => run(async () => {
    try {
      await api.saveBooks(changes.map(([slug, d]) => ({ op: "stock" as const, slug, delta: d })));
      setDelta({});
      say(SAVED);
      await reload();
    } catch (e) { say(errText(e), "err"); }
  });

  return (
    <section className={changes.length ? "adm-has-bar" : ""}>
      <div className="adm-row">
        <input className="adm-search" type="search" placeholder="Название или автор" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск книги" />
        <button className="btn btn-primary btn-sm" onClick={() => setEditing({ book: emptyBook(content.genres[0]?.slug ?? ""), isNew: true })}>+ Книга</button>
      </div>
      <div className="chips adm-chips">
        {FILTERS.map((f) => <button key={f.id} className="chip" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>)}
      </div>
      {!list.length && <p className="adm-empty">Ничего не нашлось.</p>}
      <ul className="adm-books">
        {list.map((b) => {
          const d = delta[b.slug] ?? 0;
          const n = Math.max(0, b.stock + d);
          return (
            <li key={b.slug} className="adm-book">
              <button className="adm-book-main" onClick={() => setEditing({ book: b, isNew: false })}>
                <img src={`${site}/covers/sm/${b.slug}.webp`} alt="" width={48} height={68} loading="lazy" onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }} />
                <span className="adm-book-text">
                  <b>{b.title}</b>
                  <small>{[b.author, b.price != null ? rub(b.price) : "цена по запросу", b.rare && "редкая", b.condition === "used" && "б/у", b.hidden && "скрыта"].filter(Boolean).join(" · ")}</small>
                </span>
              </button>
              <div className={`qty adm-qty${d ? " is-changed" : ""}`} role="group" aria-label={`Остаток: ${b.title}`}>
                <button onClick={() => setDelta((x) => ({ ...x, [b.slug]: (x[b.slug] ?? 0) - 1 }))} disabled={n <= 0} aria-label="Меньше">−</button>
                <output aria-live="polite">{n}</output>
                <button onClick={() => setDelta((x) => ({ ...x, [b.slug]: (x[b.slug] ?? 0) + 1 }))} aria-label="Больше">+</button>
              </div>
            </li>
          );
        })}
      </ul>
      {changes.length > 0 && (
        <div className="adm-bar">
          <span>Изменены остатки: {changes.length}</span>
          <button className="btn btn-ghost btn-sm" onClick={() => setDelta({})}>Сбросить</button>
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={saveStock}>{busy ? "Сохраняю…" : "Сохранить"}</button>
        </div>
      )}
    </section>
  );
}

export function emptyBook(genre: string): Book {
  return {
    slug: "", title: "", subtitle: "", author: "", publisher: "", year: null, pages: null, binding: "", format: "",
    price: null, oldPrice: null, stock: 1, condition: "new", conditionGrade: null, conditionNote: "", rare: false,
    genre, tags: ["new"], excerpt: "", description: "", photos: [], library: null,
  };
}

const uniqueSlug = (title: string, books: Book[], own = "") => {
  const base = slugify(title || "kniga");
  let s = base, i = 2;
  while (books.some((b) => b.slug === s && b.slug !== own)) s = `${base}-${i++}`;
  return s;
};

const TAGS = [{ id: "new", label: "Новинка" }, { id: "hit", label: "Хит" }, { id: "recommended", label: "Советует магазин" }];
const GRADES = [{ id: "like-new", label: "Как новая" }, { id: "good", label: "Хорошее" }, { id: "fair", label: "Заметны следы" }];
type NewPhoto = { path: string; blob: Blob; preview: string };
const num = (s: string) => (s.trim() === "" ? null : Number(s.replace(/\s/g, "")));

function BookEditor({ initial, isNew, draftPhoto, onClose, onSaved }: { initial: Book; isNew: boolean; draftPhoto?: Blob; onClose: () => void; onSaved: () => Promise<void> }) {
  const { content, api, say, site } = useAdmin();
  const [b, setB] = useState<Book>(initial);
  const [nums, setNums] = useState({ year: str(initial.year), pages: str(initial.pages), price: str(initial.price), oldPrice: str(initial.oldPrice), stock: str(initial.stock) });
  const [slugTouched, setSlugTouched] = useState(!isNew || !!initial.slug);
  const [cover, setCover] = useState<CoverFiles | null>(null);
  const [cropping, setCropping] = useState<Blob | null>(draftPhoto ?? null);
  const [photos, setPhotos] = useState<NewPhoto[]>([]);
  const [err, setErr] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);
  const [busy, run] = useBusy();
  const coverInput = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const set = (p: Partial<Book>) => setB((x) => ({ ...x, ...p }));
  const books = content!.books;
  const pdfs = content!.library.filter((l) => l.type === "pdf");
  const audios = content!.library.filter((l) => l.type === "audio");

  useEffect(() => { top.current?.scrollIntoView({ block: "start" }); }, []);

  const save = () => run(async () => {
    setErr("");
    const slug = isNew ? b.slug || uniqueSlug(b.title, books) : b.slug;
    if (!b.title.trim()) return setErr("Напишите название книги.");
    if (isNew && books.some((x) => x.slug === slug)) return setErr(`Адрес «${slug}» уже занят другой книгой. Поменяйте его.`);
    if (isNew && !cover) return setErr("Добавьте обложку: на сайте у каждой книги она есть.");
    const n = Object.fromEntries(Object.entries(nums).map(([k, v]) => [k, num(v)]));
    if (Object.values(n).some((v) => v !== null && !Number.isInteger(v))) return setErr("Год, страницы, цены и остаток — целые числа.");
    const uploads: Upload[] = [];
    if (cover) {
      uploads.push({ path: `covers/tg/${slug}.jpg`, base64: await toBase64(cover.jpg) });
      if (cover.webp && cover.sm) {
        uploads.push({ path: `covers/${slug}.webp`, base64: await toBase64(cover.webp) }, { path: `covers/sm/${slug}.webp`, base64: await toBase64(cover.sm) });
      }
    }
    const newPaths: string[] = [];
    for (const p of photos) {
      const path = p.path.replace("{slug}", slug);
      newPaths.push(path);
      uploads.push({ path, base64: await toBase64(p.blob) });
    }
    const book: Book = {
      ...b, slug,
      year: n.year, pages: n.pages, price: n.price, oldPrice: n.oldPrice, stock: n.stock ?? 0,
      photos: [...b.photos, ...newPaths],
    };
    try {
      await api.saveBooks([{ op: "upsert", book, isNew }], uploads);
      say(isNew ? "Книга добавлена. Сайт обновится через 1–2 минуты, потом бот предложит пост в канал." : SAVED);
      await onSaved();
    } catch (e) { setErr(errText(e)); }
  });

  const remove = () => run(async () => {
    try {
      const r = await api.saveBooks([{ op: "delete", slug: b.slug }]);
      const swap = r.replaced?.length ? ` На витрине вместо неё: ${r.replaced.join(", ")}.` : "";
      say(`Книга удалена совсем: из каталога, с обложкой и фото, вместе с подписками на неё.${swap} Сайт обновится через 1–2 минуты.`);
      await onSaved();
    }
    catch (e) { setErr(errText(e)); }
  });

  const addPhoto = async (file: File) => {
    try {
      const p = await photoFile(file);
      const used = new Set([...b.photos, ...photos.map((x) => x.path)]);
      let i = 1, path = "";
      do { path = `photos/{slug}${i === 1 ? "" : `-${i}`}.${p.ext}`; i++; } while (used.has(path) || used.has(path.replace("{slug}", b.slug)));
      setPhotos((x) => [...x, { path, blob: p.blob, preview: p.preview }]);
    } catch { say("Не удалось открыть фото", "err"); }
  };

  if (cropping) {
    return <CoverCrop source={cropping} onCancel={() => setCropping(null)} onDone={(f) => { setCover(f); setCropping(null); }} />;
  }

  const coverSrc = cover?.preview ?? (isNew ? "" : `${site}/covers/${b.slug}.webp`);
  return (
    <div className="adm-editor" ref={top}>
      <div className="adm-editor-head">
        <button className="btn btn-ghost btn-sm" onClick={onClose}>‹ Назад</button>
        <h2 className="adm-h2">{isNew ? "Новая книга" : "Книга"}</h2>
      </div>

      <div className="adm-cover-row">
        <div className="adm-cover">
          {coverSrc ? <img src={coverSrc} alt="Обложка" width={600} height={850} /> : <span>Нет обложки</span>}
        </div>
        <div className="adm-cover-keys">
          <button className="btn btn-primary btn-sm" onClick={() => coverInput.current?.click()}>{coverSrc ? "Заменить обложку" : "Добавить обложку"}</button>
          <p className="adm-muted adm-small">Сфотографируйте книгу прямо, при хорошем свете. Потом перетащите 4 точки к углам — обложка выровняется сама.</p>
          <input ref={coverInput} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setCropping(f); e.target.value = ""; }} />
        </div>
      </div>

      <div className="adm-form">
        <F label="Название *"><input value={b.title} maxLength={200} onChange={(e) => { set({ title: e.target.value }); if (isNew && !slugTouched) set({ title: e.target.value, slug: uniqueSlug(e.target.value, books) }); }} /></F>
        <F label="Подзаголовок"><input value={b.subtitle} maxLength={300} onChange={(e) => set({ subtitle: e.target.value })} /></F>
        <F label="Автор"><input value={b.author} maxLength={200} onChange={(e) => set({ author: e.target.value })} /></F>
        <div className="adm-grid2">
          <F label="Цена, ₽"><input inputMode="numeric" value={nums.price} onChange={(e) => setNums({ ...nums, price: e.target.value })} placeholder="по запросу" /></F>
          <F label="Старая цена, ₽"><input inputMode="numeric" value={nums.oldPrice} onChange={(e) => setNums({ ...nums, oldPrice: e.target.value })} placeholder="—" /></F>
          <F label="В наличии, шт."><input inputMode="numeric" value={nums.stock} onChange={(e) => setNums({ ...nums, stock: e.target.value })} /></F>
          <F label="Жанр">
            <select value={b.genre} onChange={(e) => set({ genre: e.target.value })}>
              {content!.genres.map((g) => <option key={g.slug} value={g.slug}>{g.title}</option>)}
            </select>
          </F>
        </div>

        <fieldset className="field">
          <legend>Отметки</legend>
          <div className="chips adm-chips">
            {TAGS.map((t) => (
              <button type="button" key={t.id} className="chip" aria-pressed={b.tags.includes(t.id)}
                onClick={() => set({ tags: b.tags.includes(t.id) ? b.tags.filter((x) => x !== t.id) : [...b.tags, t.id] })}>{t.label}</button>
            ))}
            <button type="button" className="chip" aria-pressed={b.rare} onClick={() => set({ rare: !b.rare })}>Редкая</button>
            <button type="button" className="chip" aria-pressed={!!b.hidden} onClick={() => set({ hidden: !b.hidden || undefined })}>Скрыть с сайта</button>
          </div>
        </fieldset>

        <fieldset className="field">
          <legend>Состояние</legend>
          <div className="seg">
            {(["new", "used"] as const).map((c) => (
              <label key={c} className="seg-opt"><input type="radio" checked={b.condition === c} onChange={() => set({ condition: c, ...(c === "new" && { conditionGrade: null, conditionNote: "" }) })} /><span>{c === "new" ? "Новая" : "Б/у"}</span></label>
            ))}
          </div>
        </fieldset>
        {b.condition === "used" && (
          <>
            <F label="Оценка">
              <select value={b.conditionGrade ?? ""} onChange={(e) => set({ conditionGrade: (e.target.value || null) as Book["conditionGrade"] })}>
                <option value="">не указана</option>
                {GRADES.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
              </select>
            </F>
            <F label="Заметка о состоянии"><input value={b.conditionNote} maxLength={300} onChange={(e) => set({ conditionNote: e.target.value })} placeholder="Например: подпись на форзаце" /></F>
          </>
        )}

        <F label="Коротко" hint="одна фраза для карточки"><input value={b.excerpt} maxLength={300} onChange={(e) => set({ excerpt: e.target.value })} /></F>
        <F label="Описание"><textarea rows={7} value={b.description} maxLength={8000} onChange={(e) => set({ description: e.target.value })} /></F>

        <details className="adm-details">
          <summary>Издание: издательство, год, страницы, переплёт</summary>
          <div className="adm-grid2">
            <F label="Издательство"><input value={b.publisher} maxLength={120} onChange={(e) => set({ publisher: e.target.value })} /></F>
            <F label="Год"><input inputMode="numeric" value={nums.year} onChange={(e) => setNums({ ...nums, year: e.target.value })} /></F>
            <F label="Страниц"><input inputMode="numeric" value={nums.pages} onChange={(e) => setNums({ ...nums, pages: e.target.value })} /></F>
            <F label="Переплёт"><input value={b.binding} maxLength={60} onChange={(e) => set({ binding: e.target.value })} placeholder="Твёрдый переплёт" /></F>
            <F label="Формат"><input value={b.format} maxLength={60} onChange={(e) => set({ format: e.target.value })} placeholder="17 × 24 см" /></F>
          </div>
        </details>

        <div className="field">
          <span className="adm-label">Фото экземпляра <span className="field-hint">· для б/у и редких</span></span>
          <div className="adm-photos">
            {b.photos.map((p) => (
              <figure key={p}><img src={`${site}/${p}`} alt="" /><button type="button" onClick={() => set({ photos: b.photos.filter((x) => x !== p) })} aria-label="Убрать фото">×</button></figure>
            ))}
            {photos.map((p) => (
              <figure key={p.path}><img src={p.preview} alt="" /><button type="button" onClick={() => setPhotos((x) => x.filter((y) => y !== p))} aria-label="Убрать фото">×</button></figure>
            ))}
            {b.photos.length + photos.length < 8 && <button type="button" className="adm-photo-add" onClick={() => photoInput.current?.click()}>+ Фото</button>}
          </div>
          <input ref={photoInput} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) addPhoto(f); e.target.value = ""; }} />
        </div>

        {(pdfs.length > 0 || audios.length > 0) && (
          <div className="adm-grid2">
            <F label="Читать в библиотеке">
              <select value={b.library?.read ?? ""} onChange={(e) => set({ library: { read: e.target.value || null, listen: b.library?.listen ?? null } })}>
                <option value="">нет</option>
                {pdfs.map((l) => <option key={l.slug} value={l.slug}>{l.title}</option>)}
              </select>
            </F>
            <F label="Слушать в библиотеке">
              <select value={b.library?.listen ?? ""} onChange={(e) => set({ library: { read: b.library?.read ?? null, listen: e.target.value || null } })}>
                <option value="">нет</option>
                {audios.map((l) => <option key={l.slug} value={l.slug}>{l.title}</option>)}
              </select>
            </F>
          </div>
        )}

        {isNew ? (
          <F label="Адрес страницы" hint={`/book/${b.slug || "…"}/`}>
            <input value={b.slug} maxLength={50} onChange={(e) => { setSlugTouched(true); set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") }); }} />
          </F>
        ) : <p className="adm-muted adm-small">Адрес страницы: /book/{b.slug}/</p>}

        {err && <p className="adm-alert" role="alert">{err}</p>}
      </div>

      <div className="adm-bar adm-bar-editor">
        {!isNew && !confirmDel && <button className="btn btn-ghost btn-sm" onClick={() => setConfirmDel(true)}>Удалить</button>}
        {confirmDel && <><span>Удалить книгу совсем? Обложка, фото и подписки на неё тоже удалятся, вернуть нельзя.</span><button className="btn btn-ghost btn-sm" onClick={() => setConfirmDel(false)}>Нет</button><button className="btn btn-primary btn-sm" disabled={busy} onClick={remove}>Да, удалить</button></>}
        {!confirmDel && <button className="btn btn-primary btn-sm" disabled={busy} onClick={save}>{busy ? "Сохраняю…" : isNew ? "Опубликовать" : "Сохранить"}</button>}
      </div>
    </div>
  );
}

const str = (v: number | null | undefined) => (v == null ? "" : String(v));

export function F({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="field adm-field">
      <span className="adm-label">{label}{hint && <span className="field-hint"> · {hint}</span>}</span>
      {children}
    </label>
  );
}
