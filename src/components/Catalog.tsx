"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import BookCard, { type CardBook } from "./BookCard";
import { Sheet } from "./BookActions";
import WantButton from "./WantButton";
import { CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon, SearchIcon, SortIcon } from "./Icons";
import { search, type SearchDoc } from "@/lib/search";
import { authorsOf } from "@/lib/stock";
import { plural } from "@/lib/format";

type Genre = { slug: string; title: string };
type Sort = "default" | "new" | "popular" | "cheap" | "expensive";
type Cond = "" | "new" | "used";
type Filters = { q: string; genre: string; pub: string[]; author: string[]; stock: boolean; cond: Cond; rare: boolean; sort: Sort; page: number };
type Facet = "genre" | "pub" | "author" | "stock" | "cond" | "rare";

const SORTS: { v: Sort; label: string }[] = [
  { v: "default", label: "Сначала редкие" },
  { v: "new", label: "Сначала новинки" },
  { v: "popular", label: "Популярные" },
  { v: "cheap", label: "Сначала дешевле" },
  { v: "expensive", label: "Сначала дороже" },
];
const EMPTY: Filters = { q: "", genre: "", pub: [], author: [], stock: false, cond: "", rare: false, sort: "default", page: 1 };
/* books on one page: 6 rows of 2 on a phone, 3 rows of 4 on a laptop */
const PER_PAGE = 12;

function parse(search: string): Filters {
  const p = new URLSearchParams(search);
  // a hand-made URL can be huge: cap the number and length of values
  const list = (k: string) => p.getAll(k).slice(0, 20).flatMap((v) => v.slice(0, 120).split(/\s*,\s*/)).filter(Boolean).slice(0, 20);
  const sort = p.get("sort") as Sort;
  const cond = p.get("cond") as Cond;
  return {
    q: (p.get("q") ?? "").slice(0, 100),
    genre: (p.get("genre") ?? "").slice(0, 40),
    pub: p.getAll("pub").slice(0, 20).map((v) => v.slice(0, 120)).filter(Boolean),
    author: list("author"),
    stock: p.get("stock") === "1",
    cond: cond === "new" || cond === "used" ? cond : "",
    rare: p.get("rare") === "1",
    sort: SORTS.some((s) => s.v === sort) ? sort : "default",
    page: Math.min(999, Math.max(1, parseInt(p.get("page") ?? "", 10) || 1)),
  };
}

function serialize(f: Filters) {
  const p = new URLSearchParams();
  if (f.q.trim()) p.set("q", f.q.trim());
  if (f.genre) p.set("genre", f.genre);
  f.pub.forEach((v) => p.append("pub", v));
  f.author.forEach((v) => p.append("author", v));
  if (f.stock) p.set("stock", "1");
  if (f.cond) p.set("cond", f.cond);
  if (f.rare) p.set("rare", "1");
  if (f.sort !== "default") p.set("sort", f.sort);
  if (f.page > 1) p.set("page", String(f.page));
  const q = p.toString();
  return q ? `?${q}` : "";
}

function matches(b: CardBook, f: Filters, skip?: Facet) {
  if (skip !== "genre" && f.genre && b.genre !== f.genre) return false;
  if (skip !== "pub" && f.pub.length && !f.pub.includes(b.publisher)) return false;
  if (skip !== "author" && f.author.length && !authorsOf(b.author).some((a) => f.author.includes(a))) return false;
  if (skip !== "stock" && f.stock && b.stock <= 0) return false;
  if (skip !== "cond" && f.cond && b.condition !== f.cond) return false;
  if (skip !== "rare" && f.rare && !b.rare) return false;
  return true;
}

function sortBooks(list: CardBook[], sort: Sort) {
  const inStock = (b: CardBook) => (b.stock > 0 ? 0 : 1);
  const rare = (b: CardBook) => (b.rare ? 0 : 1);
  const tag = (b: CardBook, t: string) => (b.tags.includes(t) ? 0 : 1);
  const price = (b: CardBook, dir: 1 | -1) => (b.price == null ? Infinity : b.price * dir);
  const by: Record<Sort, (a: CardBook, b: CardBook) => number> = {
    // rare books open the catalog, the ones you can buy right now first among them
    default: (a, b) => rare(a) - rare(b) || inStock(a) - inStock(b),
    new: (a, b) => tag(a, "new") - tag(b, "new") || (b.year ?? 0) - (a.year ?? 0) || inStock(a) - inStock(b),
    popular: (a, b) => tag(a, "hit") - tag(b, "hit") || tag(a, "recommended") - tag(b, "recommended") || inStock(a) - inStock(b),
    cheap: (a, b) => inStock(a) - inStock(b) || price(a, 1) - price(b, 1),
    expensive: (a, b) => inStock(a) - inStock(b) || price(a, -1) - price(b, -1),
  };
  return [...list].sort(by[sort]);
}

const countText = (n: number) => `${n} ${plural(n, "книга", "книги", "книг")}`;

type SheetKind = "genre" | "pub" | "author" | "state" | "sort" | null;

export default function Catalog({ books, genres, weekSlug }: { books: CardBook[]; genres: Genre[]; weekSlug?: string }) {
  const [f, setF] = useState<Filters>(EMPTY);
  const [open, setOpen] = useState<SheetKind>(null);
  const top = useRef<HTMLElement>(null);

  // filters live in the URL so a filtered catalog can be shared and survives "back"
  useEffect(() => {
    const read = () => setF(parse(window.location.search));
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);

  // any change of filters starts again from the first page
  const update = (patch: Partial<Filters>) => setF((prev) => ({ ...prev, page: 1, ...patch }));

  // the URL follows the filters after the render (writing history inside a state updater upsets the router)
  useEffect(() => {
    if (f === EMPTY) return; // the first render, before the URL has been read
    const url = `${window.location.pathname}${serialize(f)}`;
    if (url !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, "", url);
  }, [f]);

  // the search box looks through every category at once: title and author, typos and wrong keyboard layout forgiven
  const docs = useMemo<SearchDoc[]>(
    () => books.map((b) => ({ kind: "book", slug: b.slug, title: b.title, author: b.author, href: `/book/${b.slug}/` })),
    [books],
  );
  const hits = useMemo(() => {
    if (!f.q.trim()) return null;
    const rank = new Map<string, number>();
    search(docs, f.q, books.length).forEach((d, i) => rank.set(d.slug, i));
    return rank;
  }, [docs, f.q, books.length]);
  const pool = useMemo(() => (hits ? books.filter((b) => hits.has(b.slug)) : books), [books, hits]);

  const shown = useMemo(() => {
    const list = pool.filter((b) => matches(b, f));
    // a search keeps the best matches on top unless the visitor picked a sort of their own
    if (hits && f.sort === "default") return [...list].sort((a, b) => hits.get(a.slug)! - hits.get(b.slug)!);
    return sortBooks(list, f.sort);
  }, [pool, hits, f]);
  const pages = Math.max(1, Math.ceil(shown.length / PER_PAGE));
  const page = Math.min(f.page, pages);
  const onPage = shown.slice((page - 1) * PER_PAGE, page * PER_PAGE);

  const goPage = (n: number) => {
    update({ page: n });
    const el = top.current;
    const head = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--row-h"), 10) || 64;
    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - head - 12, behavior: "smooth" });
  };

  const count = (skip: Facet, test: (b: CardBook) => boolean) => pool.filter((b) => matches(b, f, skip) && test(b)).length;

  const genreChips = genres
    .map((g) => ({ ...g, n: count("genre", (b) => b.genre === g.slug) }))
    .filter((g) => g.n > 0 || g.slug === f.genre);

  const publishers = useMemo(
    () => [...new Set(books.map((b) => b.publisher).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ru")),
    [books],
  );
  const authors = useMemo(
    () => [...new Set(books.flatMap((b) => authorsOf(b.author)))].sort((a, b) => a.localeCompare(b, "ru")),
    [books],
  );

  const stateActive = Number(f.stock) + Number(!!f.cond) + Number(f.rare);
  const anyFilter = !!f.q.trim() || !!f.genre || f.pub.length > 0 || f.author.length > 0 || stateActive > 0;
  const pillText = (base: string, sel: string[]) => (sel.length === 1 ? sel[0] : sel.length > 1 ? `${base} · ${sel.length}` : base);
  const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  return (
    <section className="catalog" aria-label="Каталог книг" ref={top}>
      <div className="wrap">
        <CatalogSearch value={f.q} onChange={(q) => update({ q })} />

        <div className="toolbar">
          <div className="filters" role="group" aria-label="Фильтры">
            <button className="pill pill-cat" data-on={!!f.genre} onClick={() => setOpen("genre")}>
              <span className="pill-text">{genres.find((g) => g.slug === f.genre)?.title ?? "Категории"}</span><ChevronDownIcon />
            </button>
            <button className="pill" data-on={f.pub.length > 0} onClick={() => setOpen("pub")}>
              <span className="pill-text">{pillText("Издательство", f.pub)}</span><ChevronDownIcon />
            </button>
            <button className="pill" data-on={f.author.length > 0} onClick={() => setOpen("author")}>
              <span className="pill-text">{pillText("Автор", f.author)}</span><ChevronDownIcon />
            </button>
            <button className="pill" data-on={stateActive > 0} onClick={() => setOpen("state")}>
              <span className="pill-text">{stateActive ? `Наличие · ${stateActive}` : "Наличие"}</span><ChevronDownIcon />
            </button>
          </div>
          <div className="toolbar-row">
            <p className="found" aria-live="polite">
              {countText(shown.length)}
              {anyFilter && <button className="reset" onClick={() => update({ ...EMPTY, sort: f.sort })}>Сбросить</button>}
            </p>
            <button className="sort-btn" onClick={() => setOpen("sort")}>
              <SortIcon /> {SORTS.find((s) => s.v === f.sort)!.label}
            </button>
          </div>
        </div>

        {shown.length > 0 ? (
          <>
            <div className="cat-grid" key={page}>
              {onPage.map((b) => (<BookCard key={b.slug} book={b} week={b.slug === weekSlug} />))}
            </div>
            {pages > 1 && <Pager page={page} pages={pages} onPick={goPage} />}
            <div className="cat-want">
              <p><b>Ищете редкую книгу?</b> Оставьте запрос — бот в Telegram сообщит, как только она появится на сайте.</p>
              <WantButton query={f.q.trim()} className="btn btn-outline" />
            </div>
          </>
        ) : (
          <div className="cat-empty">
            <p>{f.q.trim() ? `По запросу «${f.q.trim()}» книг пока нет. Оставьте запрос — бот в Telegram сообщит, как только такая книга появится на сайте.` : "По этим условиям книг нет."}</p>
            <div className="cat-empty-actions">
              {f.q.trim() && <WantButton query={f.q.trim()} />}
              <button className="btn btn-outline" onClick={() => update({ ...EMPTY, sort: f.sort })}>Сбросить фильтры</button>
            </div>
          </div>
        )}
      </div>

      {open === "genre" && (
        <Sheet onClose={() => setOpen(null)} label="Категории" className="sheet-list">
          <SheetHead title="Категории" onReset={f.genre ? () => update({ genre: "" }) : undefined} />
          <div className="opt-scroll">
            <Option radio on={!f.genre} n={count("genre", () => true)} onClick={() => { update({ genre: "" }); setOpen(null); }}>Все книги</Option>
            {genreChips.map((g) => (
              <Option key={g.slug} radio on={f.genre === g.slug} n={g.n} onClick={() => { update({ genre: g.slug }); setOpen(null); }}>{g.title}</Option>
            ))}
          </div>
        </Sheet>
      )}
      {open === "pub" && (
        <OptionsSheet
          title="Издательство" total={shown.length} onClose={() => setOpen(null)}
          onReset={f.pub.length ? () => update({ pub: [] }) : undefined}
          options={publishers.map((v) => ({ v, n: count("pub", (b) => b.publisher === v), on: f.pub.includes(v) }))}
          onPick={(v) => update({ pub: toggle(f.pub, v) })}
        />
      )}
      {open === "author" && (
        <OptionsSheet
          title="Автор" total={shown.length} onClose={() => setOpen(null)} searchable
          onReset={f.author.length ? () => update({ author: [] }) : undefined}
          options={authors.map((v) => ({ v, n: count("author", (b) => authorsOf(b.author).includes(v)), on: f.author.includes(v) }))}
          onPick={(v) => update({ author: toggle(f.author, v) })}
        />
      )}
      {open === "state" && (
        <Sheet onClose={() => setOpen(null)} label="Наличие и состояние" className="sheet-list">
          <SheetHead title="Наличие" onReset={stateActive ? () => update({ stock: false, cond: "", rare: false }) : undefined} />
          <div className="opt-scroll">
            <Option on={f.stock} n={count("stock", (b) => b.stock > 0)} onClick={() => update({ stock: !f.stock })}>Только в наличии</Option>
            <Option on={f.rare} n={count("rare", (b) => b.rare)} onClick={() => update({ rare: !f.rare })}>Редкие издания</Option>
            <h3 className="opt-group">Экземпляр</h3>
            <Option radio on={f.cond === ""} onClick={() => update({ cond: "" })}>Любой</Option>
            <Option radio on={f.cond === "new"} n={count("cond", (b) => b.condition === "new")} onClick={() => update({ cond: "new" })}>Новые</Option>
            <Option radio on={f.cond === "used"} n={count("cond", (b) => b.condition === "used")} onClick={() => update({ cond: "used" })}>Б/у</Option>
          </div>
          <SheetFoot total={shown.length} onClose={() => setOpen(null)} />
        </Sheet>
      )}
      {open === "sort" && (
        <Sheet onClose={() => setOpen(null)} label="Сортировка" className="sheet-list">
          <SheetHead title="Сортировка" />
          <div className="opt-scroll">
            {SORTS.map((s) => (
              <Option key={s.v} radio on={f.sort === s.v} onClick={() => { update({ sort: s.v }); setOpen(null); }}>{s.label}</Option>
            ))}
          </div>
        </Sheet>
      )}
    </section>
  );
}

/** 1 2 3 … with arrows; long runs fold into "…" around the current page */
function Pager({ page, pages, onPick }: { page: number; pages: number; onPick: (n: number) => void }) {
  const nums: (number | "…")[] = [];
  for (let n = 1; n <= pages; n++) {
    if (n === 1 || n === pages || Math.abs(n - page) <= 1) nums.push(n);
    else if (nums[nums.length - 1] !== "…") nums.push("…");
  }
  return (
    <nav className="pager" aria-label="Страницы каталога">
      <button className="pager-arrow" onClick={() => onPick(page - 1)} disabled={page === 1} aria-label="Предыдущая страница"><ChevronLeftIcon /></button>
      {nums.map((n, i) => n === "…"
        ? <span key={`gap${i}`} className="pager-gap" aria-hidden>…</span>
        : <button key={n} className="pager-n" aria-current={n === page ? "page" : undefined} onClick={() => onPick(n)} aria-label={`Страница ${n}`}>{n}</button>)}
      <button className="pager-arrow" onClick={() => onPick(page + 1)} disabled={page === pages} aria-label="Следующая страница"><ChevronRightIcon /></button>
    </nav>
  );
}

function SheetHead({ title, onReset }: { title: string; onReset?: () => void }) {
  return (
    <div className="opt-head">
      <h2>{title}</h2>
      {onReset && <button className="reset" onClick={onReset}>Сбросить</button>}
    </div>
  );
}

function SheetFoot({ total, onClose }: { total: number; onClose: () => void }) {
  return (
    <div className="opt-foot">
      <button className="btn btn-primary btn-wide" onClick={onClose} disabled={total === 0}>
        {total ? `Показать ${countText(total)}` : "Книг нет"}
      </button>
    </div>
  );
}

function Option({ on, n, radio = false, onClick, children }: { on: boolean; n?: number; radio?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button className="opt" role={radio ? "radio" : "checkbox"} aria-checked={on} onClick={onClick} disabled={!on && n === 0}>
      <span className={radio ? "opt-box opt-radio" : "opt-box"}>{!radio || on ? <CheckIcon /> : null}</span>
      <span className="opt-label">{children}</span>
      {n != null && <span className="opt-n">{n}</span>}
    </button>
  );
}

function OptionsSheet({ title, options, onPick, onClose, onReset, total, searchable = false }: {
  title: string; options: { v: string; n: number; on: boolean }[]; onPick: (v: string) => void;
  onClose: () => void; onReset?: () => void; total: number; searchable?: boolean;
}) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const list = needle ? options.filter((o) => o.v.toLowerCase().includes(needle)) : options;
  return (
    <Sheet onClose={onClose} label={title} className="sheet-list">
      <SheetHead title={title} onReset={onReset} />
      {searchable && options.length > 8 && (
        <label className="opt-search">
          <SearchIcon />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Найти автора" aria-label="Найти автора" />
          {q && <button onClick={() => setQ("")} aria-label="Очистить"><CloseIcon /></button>}
        </label>
      )}
      <div className="opt-scroll">
        {list.map((o) => (<Option key={o.v} on={o.on} n={o.n} onClick={() => onPick(o.v)}>{o.v}</Option>))}
        {list.length === 0 && <p className="opt-none">Никого не нашли</p>}
      </div>
      <SheetFoot total={total} onClose={onClose} />
    </Sheet>
  );
}

/** The catalog's own search box: always in view above the filters, filters the grid as you type. */
function CatalogSearch({ value, onChange }: { value: string; onChange: (q: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <form className="cat-search" role="search" onSubmit={(e) => { e.preventDefault(); input.current?.blur(); }}>
      <SearchIcon />
      <input
        ref={input} type="search" enterKeyHint="search" value={value} maxLength={100}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Найти книгу: название или автор" aria-label="Поиск по каталогу"
        autoComplete="off" spellCheck={false}
      />
      {value && <button type="button" onClick={() => { onChange(""); input.current?.focus(); }} aria-label="Очистить поиск"><CloseIcon /></button>}
    </form>
  );
}
