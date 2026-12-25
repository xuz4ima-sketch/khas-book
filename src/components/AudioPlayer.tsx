"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import TCover from "./TCover";
import { Back15Icon, ChevronDownIcon, Fwd15Icon, NextIcon, PauseIcon, PlayIcon, PrevIcon, QueueIcon } from "./Icons";
import type { LibraryItem } from "@/lib/data";
import { duration, totalDuration } from "@/lib/format";
import { listenProgress } from "@/lib/progress";
import { goal } from "@/lib/metrika";
import { haptic } from "@/lib/haptic";
import { cycleSpeed, openChapter, prepare, seek, skip, toggle, usePlayer, load } from "@/lib/player";

/** Bars for the wave: fixed per chapter, so the same chapter always draws the same shape. */
function bars(seed: string, n: number) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const rnd = () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
  const out: number[] = [];
  let prev = 0.4;
  for (let i = 0; i < n; i++) {
    const edge = Math.min(1, i / 6, (n - 1 - i) / 6); // quiet at both ends, like a real recording
    const quiet = rnd() < 0.18;
    const v = quiet ? 0.08 : prev * 0.35 + rnd() * 0.65;
    prev = v;
    out.push(Math.max(0.07, v * (0.25 + 0.75 * edge)));
  }
  return out;
}

export default function AudioPlayer({ item }: { item: LibraryItem }) {
  const chapters = item.chapters ?? [];
  const p = usePlayer();
  const active = p.item?.slug === item.slug;
  const total = chapters.reduce((n, c) => n + c.duration, 0);

  // what this page shows while another book is playing: where the listener stopped in this one
  const [own, setOwn] = useState({ ch: 0, time: 0 });
  useEffect(() => {
    const s = listenProgress.get(item.slug);
    if (s && s.chapter < chapters.length) setOwn({ ch: s.chapter, time: s.time });
    prepare(item);
  }, [item, chapters.length]);

  const ch = active ? p.ch : own.ch;
  const time = active ? p.time : own.time;
  const dur = active && p.dur ? p.dur : chapters[ch]?.duration ?? 0;
  const playing = active && p.playing;
  const cur = chapters[ch];
  const wave = useMemo(() => bars(`${item.slug}:${ch}`, 64), [item.slug, ch]);
  const pct = dur ? Math.min(1, time / dur) : 0;

  const play = () => {
    haptic(10);
    if (!active) { load(item, { play: true, ch: own.ch, time: own.time }); goal("listen_play", { book: item.slug }); return; }
    if (!p.playing) goal("listen_play", { book: item.slug });
    toggle();
  };
  const pickChapter = (i: number) => {
    haptic();
    if (!active) { load(item, { play: true, ch: i, time: 0 }); return; }
    if (i === p.ch) toggle(); else openChapter(i, true);
  };
  const go = (fn: () => void) => () => { haptic(); if (!active) load(item, { ch: own.ch, time: own.time }); fn(); };

  return (
    <div className="np-page">
      <div className="wrap np-layout">
        <section className="np" aria-label={`Плеер: ${item.title}`}>
          <div className="np-top">
            <Link href="/library/?type=audio" className="np-icon" aria-label="Назад в библиотеку"><ChevronDownIcon /></Link>
            <span className="np-label">Сейчас играет</span>
            <a href="#chapters" className="np-icon" aria-label="Список глав"><QueueIcon /></a>
          </div>

          <div className={`np-cover${playing ? " is-playing" : ""}`}><TCover item={item} /></div>

          <div className="np-head">
            <button className="np-speed" onClick={() => { haptic(); cycleSpeed(); }} aria-label={`Скорость ${p.speed}×. Изменить`}>{p.speed}×</button>
            <div className="np-titles">
              <h1 className="np-title">{item.title}</h1>
              <p className="np-author">{item.author}</p>
            </div>
            <span className="np-count" aria-label={`Глава ${ch + 1} из ${chapters.length}`}>{ch + 1}/{chapters.length}</span>
          </div>
          <p className="np-chapter" aria-live="polite">{cur?.title}</p>

          <div className="np-wave" style={{ "--p": pct } as React.CSSProperties}>
            <div className="np-bars" aria-hidden>
              {wave.map((v, i) => (
                <i key={i} className={i / wave.length < pct ? "on" : undefined} style={{ height: `${Math.round(v * 100)}%` }} />
              ))}
            </div>
            <input
              type="range" min={0} max={Math.max(1, Math.floor(dur))} step={1} value={Math.floor(time)}
              onChange={(e) => { if (!active) load(item, { ch: own.ch, time: Number(e.target.value) }); else seek(Number(e.target.value)); }}
              aria-label="Позиция в главе" aria-valuetext={`${duration(time)} из ${duration(dur)}`}
            />
          </div>
          <div className="np-times"><span>{duration(time)}</span><span>{duration(dur)}</span></div>

          <div className="np-controls">
            <button className="np-ghost" onClick={go(() => skip(-15))} aria-label="Назад на 15 секунд"><Back15Icon /></button>
            <button className="np-step" onClick={go(() => openChapter(ch - 1))} disabled={ch === 0} aria-label="Предыдущая глава"><PrevIcon /></button>
            <button className={`np-play${playing ? " is-on" : ""}`} onClick={play} aria-label={playing ? "Пауза" : "Слушать"}>
              {playing ? <PauseIcon /> : <PlayIcon />}
            </button>
            <button className="np-step" onClick={go(() => openChapter(ch + 1))} disabled={ch === chapters.length - 1} aria-label="Следующая глава"><NextIcon /></button>
            <button className="np-ghost" onClick={go(() => skip(15))} aria-label="Вперёд на 15 секунд"><Fwd15Icon /></button>
          </div>

          {active && p.error && <p className="np-error" role="alert">Не удалось загрузить главу. Проверьте интернет и нажмите ещё раз.</p>}
          <p className="np-hint">Можно свернуть браузер или заблокировать экран — книга продолжит играть.</p>
        </section>

        <section className="np-list" id="chapters" aria-labelledby="chapters-title">
          <div className="np-list-head">
            <h2 id="chapters-title">Главы</h2>
            <span>{item.reader ? `${item.reader} · ` : ""}{totalDuration(total)}</span>
          </div>
          <ol className="chapters">
            {chapters.map((c, i) => (
              <li key={c.file}>
                <button className="chapter" aria-current={i === ch ? "true" : undefined} onClick={() => pickChapter(i)}>
                  <span className="chapter-n">{i === ch && playing ? <PauseIcon /> : i + 1}</span>
                  <span className="chapter-title">{c.title}</span>
                  <span className="chapter-dur">{duration(c.duration)}</span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  );
}
