"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { search, type SearchDoc } from "@/lib/search";
import { asset } from "@/lib/asset";
import { CloseIcon, SearchIcon } from "./Icons";
import WantButton from "./WantButton";

const HINTS = ["Ибн Каййим", "Сорок хадисов", "акыда", "Умар аль-Ашкар"];
const KIND_LABEL: Record<SearchDoc["kind"], string> = { book: "Магазин", pdf: "Читать бесплатно", audio: "Слушать бесплатно" };

export default function SearchOverlay({ docs, onClose }: { docs: SearchDoc[]; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const results = useMemo(() => search(docs, q, 10), [docs, q]);

  useEffect(() => {
    input.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);
  useEffect(() => setActive(0), [q]);

  const go = (d: SearchDoc) => { onClose(); router.push(d.href); };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter" && results[active]) go(results[active]);
  };

  const groups = (["book", "pdf", "audio"] as const)
    .map((k) => ({ k, items: results.filter((r) => r.kind === k) }))
    .filter((g) => g.items.length);

  return (
    <div className="search-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="search-panel" role="dialog" aria-modal="true" aria-label="Поиск">
        <div className="wrap">
          <div className="search-bar">
            <SearchIcon />
            <input
              ref={input}
              className="search-input"
              placeholder="Название или автор"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={onKey}
              role="combobox"
              aria-expanded={results.length > 0}
              aria-controls="search-results"
              aria-autocomplete="list"
              autoComplete="off"
              spellCheck={false}
              maxLength={100}
            />
            <button className="icon-btn" onClick={onClose} aria-label="Закрыть поиск"><CloseIcon /></button>
          </div>

          {!q && (
            <div className="search-hints">
              {HINTS.map((h) => (<button key={h} onClick={() => setQ(h)}>{h}</button>))}
            </div>
          )}

          {q && results.length === 0 && (
            <div className="search-empty">
              <p>По запросу «{q}» ничего не нашлось. Проверьте написание — или оставьте запрос: бот в Telegram сообщит, как только такая книга появится на сайте.</p>
              <WantButton query={q.trim()} className="btn btn-outline" />
            </div>
          )}

          {results.length > 0 && (
            <div className="search-results" id="search-results" role="listbox">
              {groups.map((g) => (
                <div className="search-group" key={g.k}>
                  <h3>{KIND_LABEL[g.k]}</h3>
                  {g.items.map((d) => {
                    const idx = results.indexOf(d);
                    return (
                      <Link
                        key={d.kind + d.slug}
                        href={d.href}
                        className="search-item"
                        role="option"
                        aria-selected={idx === active}
                        onMouseEnter={() => setActive(idx)}
                        onClick={onClose}
                      >
                        {d.cover ? (
                          <div className="cover"><img src={asset(d.cover)} alt="" width={600} height={850} loading="lazy" decoding="async" /></div>
                        ) : (
                          <div className={`tcover tone-${d.tone}`}><span /></div>
                        )}
                        <div>
                          <div className="search-item-title">{d.title}</div>
                          {d.author && <div className="search-item-meta">{d.author}</div>}
                        </div>
                        {d.meta && <div className="search-item-side">{d.meta}</div>}
                      </Link>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
