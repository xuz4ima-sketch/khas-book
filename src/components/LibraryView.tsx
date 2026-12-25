"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import TCover from "./TCover";
import { ListenButton } from "./MiniPlayer";
import type { LibraryItem } from "@/lib/data";
import { plural, totalDuration } from "@/lib/format";
import { listenProgress, readProgress } from "@/lib/progress";

type Tab = "" | "pdf" | "audio";
const TABS: { v: Tab; label: string }[] = [
  { v: "", label: "Всё" },
  { v: "pdf", label: "Читать" },
  { v: "audio", label: "Слушать" },
];

const hrefOf = (l: LibraryItem) => (l.type === "pdf" ? `/library/read/${l.slug}/` : `/library/listen/${l.slug}/`);

export default function LibraryView({ items }: { items: LibraryItem[] }) {
  const [tab, setTab] = useState<Tab>("");
  const [progress, setProgress] = useState<Record<string, string>>({});

  useEffect(() => {
    const read = () => {
      const t = new URLSearchParams(window.location.search).get("type");
      setTab(t === "pdf" || t === "audio" ? t : "");
    };
    read();
    window.addEventListener("popstate", read);
    const p: Record<string, string> = {};
    for (const l of items) {
      if (l.type === "pdf") {
        const r = readProgress.get(l.slug);
        if (r && r.page > 1) p[l.slug] = `Вы на стр. ${r.page} из ${r.pages}`;
      } else {
        const r = listenProgress.get(l.slug);
        if (r && (r.chapter > 0 || r.time > 5)) p[l.slug] = `Вы на главе ${r.chapter + 1}`;
      }
    }
    setProgress(p);
    return () => window.removeEventListener("popstate", read);
  }, [items]);

  const pick = (v: Tab) => {
    setTab(v);
    window.history.replaceState(null, "", `${window.location.pathname}${v ? `?type=${v}` : ""}`);
  };

  const pdfs = items.filter((l) => l.type === "pdf");
  const audios = items.filter((l) => l.type === "audio");

  return (
    <div className="wrap library-page">
      <nav className="chips" aria-label="Разделы библиотеки">
        {TABS.map((t) => (
          <button key={t.v} className="chip" aria-pressed={tab === t.v} onClick={() => pick(t.v)}>
            {t.label}<span className="chip-n">{t.v === "pdf" ? pdfs.length : t.v === "audio" ? audios.length : items.length}</span>
          </button>
        ))}
      </nav>

      {tab !== "audio" && (
        <section className="lib-section" aria-labelledby="lib-read">
          <h2 className="lib-section-title" id="lib-read">Читать онлайн</h2>
          <div className="lib-shelf">
            {pdfs.map((p) => (
              <Link key={p.slug} href={hrefOf(p)} className="card lib-card">
                <TCover item={p} />
                <div className="card-body">
                  <h3 className="card-title">{p.title}</h3>
                  <div className="card-author">{p.author}</div>
                  <div className="lib-meta">{progress[p.slug] ?? `PDF · ${p.pages} стр.`}</div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {tab !== "pdf" && (
        <section className="lib-section" aria-labelledby="lib-listen">
          <h2 className="lib-section-title" id="lib-listen">Слушать</h2>
          <ul className="lib-list lib-list-page">
            {audios.map((a) => {
              const total = (a.chapters ?? []).reduce((n, c) => n + c.duration, 0);
              return (
                <li key={a.slug} className="lib-row">
                  <TCover item={a} />
                  <div>
                    <Link href={hrefOf(a)} className="lib-row-title">{a.title}</Link>
                    <div className="lib-row-meta">
                      {a.author} · {a.chapters?.length ?? 0} {plural(a.chapters?.length ?? 0, "глава", "главы", "глав")} · {totalDuration(total)}
                    </div>
                    {progress[a.slug] && <div className="lib-meta">{progress[a.slug]}</div>}
                  </div>
                  <ListenButton item={a} />
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
