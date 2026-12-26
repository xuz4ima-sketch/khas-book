"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import BackButton from "./BackButton";
import { ChevronLeftIcon, ChevronRightIcon } from "./Icons";
import { asset } from "@/lib/asset";
import { readProgress } from "@/lib/progress";
import { goal } from "@/lib/metrika";

const ZOOMS = [0.75, 1, 1.25, 1.5, 2, 2.5];

export default function PdfReader({ slug, title, author, file, pages: declared }: { slug: string; title: string; author: string; file: string; pages: number }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState(false);
  const [page, setPage] = useState(1);
  const [zoomIdx, setZoomIdx] = useState(1);
  const [width, setWidth] = useState(0);
  const [rendering, setRendering] = useState(true);
  const [input, setInput] = useState("1");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const taskRef = useRef<RenderTask | null>(null);
  const total = doc?.numPages ?? declared;
  const url = asset(file);

  // open the document: pages are fetched one by one with HTTP Range, not the whole file
  useEffect(() => {
    let cancelled = false;
    let loading: { destroy: () => Promise<void> } | null = null;
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = asset("pdfjs/pdf.worker.min.mjs");
        const task = pdfjs.getDocument({
          url,
          disableAutoFetch: true,
          disableStream: true,
          enableXfa: false,
          cMapUrl: asset("pdfjs/cmaps/"),
          cMapPacked: true,
          standardFontDataUrl: asset("pdfjs/standard_fonts/"),
          wasmUrl: asset("pdfjs/wasm/"),
        });
        loading = task;
        const d = await task.promise;
        if (cancelled) return;
        const saved = readProgress.get(slug);
        const start = saved ? Math.min(Math.max(1, saved.page), d.numPages) : 1;
        setDoc(d);
        setPage(start);
        goal("read_open", { book: slug });
      } catch {
        if (!cancelled) setError(true);
      }
    })();
    return () => { cancelled = true; taskRef.current?.cancel(); loading?.destroy(); };
  }, [url, slug]);

  // follow the column width, so the page always fits the screen
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!doc || !width) return;
    let cancelled = false;
    (async () => {
      setRendering(true);
      const p = await doc.getPage(page);
      if (cancelled) return;
      const base = p.getViewport({ scale: 1 });
      const fit = Math.min(width, 860) / base.width;
      const viewport = p.getViewport({ scale: fit * ZOOMS[zoomIdx] });
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const canvas = canvasRef.current!;
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      taskRef.current?.cancel();
      const task = p.render({ canvas, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      taskRef.current = task;
      try { await task.promise; } catch { return; } // cancelled by a newer render
      if (cancelled) return;
      setRendering(false);
      if (page < doc.numPages) doc.getPage(page + 1).catch(() => {}); // warm up the next page
    })();
    return () => { cancelled = true; };
  }, [doc, page, width, zoomIdx]);

  useEffect(() => {
    setInput(String(page));
    if (doc) readProgress.set(slug, { page, pages: doc.numPages });
  }, [page, doc, slug]);

  const go = useCallback((n: number) => {
    if (!doc) return;
    const next = Math.min(Math.max(1, n), doc.numPages);
    setPage(next);
    stageRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [doc]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); go(page + 1); }
      else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); go(page - 1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, page]);

  // swipe to turn pages, but only when the page is not zoomed in (then a swipe pans)
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; };
  const onTouchEnd = (e: React.TouchEvent) => {
    const t = touch.current; touch.current = null;
    if (!t || ZOOMS[zoomIdx] > 1) return;
    const dx = e.changedTouches[0].clientX - t.x, dy = e.changedTouches[0].clientY - t.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(page + (dx < 0 ? 1 : -1));
  };

  return (
    <div className="reader">
      <div className="wrap reader-head">
        <div className="page-top">
          <BackButton fallback="/library/?type=pdf" />
          <nav className="crumbs" aria-label="Навигация">
            <Link href="/library/">Библиотека</Link><span aria-hidden>/</span><span aria-current="page">{title}</span>
          </nav>
        </div>
        <h1 className="reader-title">{title}</h1>
        <p className="reader-author">{author}</p>
      </div>

      <div className="reader-bar" role="toolbar" aria-label="Управление чтением">
        <div className="wrap reader-bar-row">
          <div className="reader-zoom">
            <button className="icon-btn" onClick={() => setZoomIdx((z) => Math.max(0, z - 1))} disabled={zoomIdx === 0} aria-label="Уменьшить">−</button>
            <span className="reader-zoom-val">{Math.round(ZOOMS[zoomIdx] * 100)}%</span>
            <button className="icon-btn" onClick={() => setZoomIdx((z) => Math.min(ZOOMS.length - 1, z + 1))} disabled={zoomIdx === ZOOMS.length - 1} aria-label="Увеличить">+</button>
          </div>
          <form className="reader-page" onSubmit={(e) => { e.preventDefault(); const n = parseInt(input, 10); if (n) go(n); else setInput(String(page)); }}>
            <button type="button" className="icon-btn" onClick={() => go(page - 1)} disabled={!doc || page <= 1} aria-label="Предыдущая страница">‹</button>
            <label htmlFor="pg" className="sr-only">Номер страницы</label>
            <input id="pg" inputMode="numeric" value={input} onChange={(e) => setInput(e.target.value.replace(/\D/g, "").slice(0, 5))} onBlur={() => setInput(String(page))} />
            <span>из {total || "…"}</span>
            <button type="button" className="icon-btn" onClick={() => go(page + 1)} disabled={!doc || page >= (doc?.numPages ?? 0)} aria-label="Следующая страница">›</button>
          </form>
          <a className="reader-dl" href={url} download><span>Скачать </span>PDF</a>
        </div>
      </div>

      <div className="reader-stage" ref={stageRef} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {error ? (
          <div className="reader-error">
            <p>Не получилось открыть книгу в браузере.</p>
            <a className="btn btn-outline" href={url} download>Скачать PDF</a>
          </div>
        ) : (
          <div className="reader-canvas" data-busy={rendering}>
            <canvas ref={canvasRef} role="img" aria-label={`«${title}», страница ${page}`} />
          </div>
        )}
      </div>

      <div className="wrap reader-nav">
        <button className="btn btn-ghost" onClick={() => go(page - 1)} disabled={!doc || page <= 1}><ChevronLeftIcon /> Предыдущая</button>
        <span className="reader-pos" aria-live="polite">Страница {page} из {total || "…"}</span>
        <button className="btn btn-primary" onClick={() => go(page + 1)} disabled={!doc || page >= (doc?.numPages ?? 0)}>Следующая <ChevronRightIcon /></button>
      </div>
    </div>
  );
}
