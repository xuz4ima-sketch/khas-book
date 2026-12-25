"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import TCover from "./TCover";
import { CloseIcon, PauseIcon, PlayIcon } from "./Icons";
import { haptic } from "@/lib/haptic";
import { stop, toggle, usePlayer, type Track } from "@/lib/player";
import { goal } from "@/lib/metrika";

/** The book keeps playing while the visitor walks around the shop: a small bar at the bottom. */
export default function MiniPlayer() {
  const p = usePlayer();
  const pathname = usePathname();
  const href = p.item ? `/library/listen/${p.item.slug}/` : "";
  const show = !!p.item && (p.playing || p.time > 0) && !pathname.startsWith(href);

  useEffect(() => {
    document.body.classList.toggle("has-mini", show);
    return () => document.body.classList.remove("has-mini");
  }, [show]);

  if (!show || !p.item) return null;
  const ch = p.item.chapters?.[p.ch];
  const pct = p.dur ? Math.min(100, (p.time / p.dur) * 100) : 0;
  return (
    <div className="mini" role="region" aria-label="Аудиоплеер">
      <Link href={href} className="mini-link">
        <span className="mini-cover"><TCover item={p.item} /></span>
        <span className="mini-text">
          <span className="mini-title">{p.item.title}</span>
          <span className="mini-ch">{ch ? `Глава ${p.ch + 1}. ${ch.title}` : p.item.author}</span>
        </span>
      </Link>
      <button className={`mini-play${p.playing ? " is-on" : ""}`} onClick={() => { haptic(10); toggle(); }} aria-label={p.playing ? "Пауза" : "Слушать"}>
        {p.playing ? <PauseIcon /> : <PlayIcon />}
      </button>
      <button className="mini-x" onClick={() => { haptic(); stop(); }} aria-label="Закрыть плеер"><CloseIcon /></button>
      <span className="mini-progress" style={{ width: `${pct}%` }} aria-hidden />
    </div>
  );
}

/** Round play button in library lists: starts the book right here, the mini player takes over. */
export function ListenButton({ item }: { item: Track }) {
  const p = usePlayer();
  const on = p.item?.slug === item.slug && p.playing;
  return (
    <button
      className={`play${on ? " is-on" : ""}`}
      onClick={() => { haptic(10); if (!on) goal("listen_play", { book: item.slug }); toggle(item); }}
      aria-label={on ? `Пауза: «${item.title}»` : `Слушать «${item.title}»`}
    >
      {on ? <PauseIcon /> : <PlayIcon />}
    </button>
  );
}
