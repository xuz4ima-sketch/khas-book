"use client";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import TCover from "./TCover";
import { ListenButton } from "./MiniPlayer";
import { ArrowLeftIcon, ArrowRightIcon, ListenIcon, ReadIcon } from "./Icons";
import type { LibraryItem } from "@/lib/data";
import { plural, totalDuration } from "@/lib/format";
import { listenProgress, readProgress } from "@/lib/progress";
import { growFrom } from "@/lib/nav";
import { haptic } from "@/lib/haptic";

type Room = "read" | "listen";

/**
 * The reading room on the home page: two white doors on the blue band, one for books, one for audio.
 * A door opens into a full-screen room (it grows out of the door), as if it were a page of its own.
 * The room lives in the address as #read / #listen, so the phone's "back" closes it,
 * and coming back from a book lands in the same room.
 */
export default function LibraryRooms({ pdfs, audios }: { pdfs: LibraryItem[]; audios: LibraryItem[] }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [progress, setProgress] = useState<Record<string, string>>({});
  const doors = useRef<Record<Room, HTMLButtonElement | null>>({ read: null, listen: null });
  const layer = useRef<HTMLDivElement>(null);
  const animate = useRef(false);
  const pushed = useRef(false);
  const closing = useRef(false);

  const shut = useCallback(async () => {
    const el = layer.current;
    const door = room && doors.current[room];
    if (!el || !door || closing.current) { setRoom(null); return; }
    closing.current = true;
    el.classList.add("is-leaving");
    await growFrom(el, door.getBoundingClientRect(), true).finished.catch(() => {});
    closing.current = false;
    setRoom(null);
    door.focus({ preventScroll: true });
  }, [room]);

  // the address decides which room is open: a fresh visit to /#read opens it at once
  useEffect(() => {
    const h = location.hash.slice(1);
    if (h === "read" || h === "listen") { animate.current = false; setRoom(h); }
  }, []);
  useEffect(() => {
    const onPop = () => {
      const h = location.hash.slice(1);
      if (h === "read" || h === "listen") { animate.current = false; setRoom(h); }
      else { pushed.current = false; shut(); }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [shut]);

  useLayoutEffect(() => {
    if (!room) return;
    const el = layer.current;
    const door = doors.current[room];
    document.documentElement.classList.add("room-open");
    if (el) { el.scrollTop = 0; el.focus({ preventScroll: true }); }
    if (el && door && animate.current) growFrom(el, door.getBoundingClientRect());
    return () => document.documentElement.classList.remove("room-open");
  }, [room]);

  useEffect(() => {
    if (!room) return;
    const p: Record<string, string> = {};
    for (const l of [...pdfs, ...audios]) {
      if (l.type === "pdf") {
        const r = readProgress.get(l.slug);
        if (r && r.page > 1) p[l.slug] = `Вы на стр. ${r.page} из ${r.pages}`;
      } else {
        const r = listenProgress.get(l.slug);
        if (r && (r.chapter > 0 || r.time > 5)) p[l.slug] = `Вы на главе ${r.chapter + 1}`;
      }
    }
    setProgress(p);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room]);

  const open = (r: Room) => {
    haptic(10);
    animate.current = true;
    pushed.current = true;
    history.pushState(history.state, "", `#${r}`);
    setRoom(r);
  };
  const close = () => {
    haptic();
    if (pushed.current) { history.back(); return; } // popstate shuts the room
    history.replaceState(history.state, "", location.pathname + location.search);
    shut();
  };

  const audioMinutes = audios.reduce((n, a) => n + (a.chapters ?? []).reduce((m, c) => m + c.duration, 0), 0);

  return (
    <>
      <div className="doors">
        <button ref={(el) => { doors.current.read = el; }} className="door" onClick={() => open("read")} aria-haspopup="dialog">
          <span className="door-top">
            <span className="door-ico"><ReadIcon /></span>
            <span className="door-go" aria-hidden><ArrowRightIcon /></span>
          </span>
          <span className="door-fan" aria-hidden>
            {pdfs.slice(0, 3).map((p) => (<TCover key={p.slug} item={p} />))}
          </span>
          <span className="door-title">Книги</span>
          <span className="door-meta">{pdfs.length} {plural(pdfs.length, "книга", "книги", "книг")} · читать онлайн</span>
        </button>
        <button ref={(el) => { doors.current.listen = el; }} className="door" onClick={() => open("listen")} aria-haspopup="dialog">
          <span className="door-top">
            <span className="door-ico"><ListenIcon /></span>
            <span className="door-go" aria-hidden><ArrowRightIcon /></span>
          </span>
          <span className="door-fan" aria-hidden>
            {audios.slice(0, 3).map((a) => (<TCover key={a.slug} item={a} />))}
          </span>
          <span className="door-title">Аудиокниги</span>
          <span className="door-meta">{audios.length} {plural(audios.length, "книга", "книги", "книг")} · {totalDuration(audioMinutes)}</span>
        </button>
      </div>

      {room && (
        <div
          ref={layer} className="room" role="dialog" aria-modal="true" tabIndex={-1}
          aria-label={room === "read" ? "Книги: читать онлайн" : "Аудиокниги: слушать"}
        >
          <div className="room-bar">
            <div className="wrap room-bar-row">
              <button className="back-btn" onClick={close}><ArrowLeftIcon />Назад</button>
              <span className="room-crumb">Читальный зал</span>
            </div>
          </div>
          <div className="wrap room-body">
            <p className="room-eyebrow">Бесплатно, без регистрации</p>
            <h2 className="room-title">{room === "read" ? "Книги" : "Аудиокниги"}</h2>
            <p className="room-lead">
              {room === "read"
                ? "Откройте книгу и читайте прямо здесь. Страница, на которой вы остановились, запомнится."
                : "Нажмите на кнопку и слушайте. Можно свернуть браузер: книга продолжит играть, а место остановки запомнится."}
            </p>

            {room === "read" ? (
              <div className="room-shelf">
                {pdfs.map((p) => (
                  <Link key={p.slug} href={`/library/read/${p.slug}/`} className="card lib-card">
                    <TCover item={p} />
                    <div className="card-body">
                      <h3 className="card-title">{p.title}</h3>
                      <div className="card-author">{p.author}</div>
                      <div className="lib-meta">{progress[p.slug] ?? `${p.pages} стр.`}</div>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <ul className="lib-list room-list">
                {audios.map((a) => {
                  const total = (a.chapters ?? []).reduce((n, c) => n + c.duration, 0);
                  return (
                    <li key={a.slug} className="lib-row">
                      <TCover item={a} />
                      <div>
                        <Link href={`/library/listen/${a.slug}/`} className="lib-row-title">{a.title}</Link>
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
            )}
          </div>
        </div>
      )}
    </>
  );
}
