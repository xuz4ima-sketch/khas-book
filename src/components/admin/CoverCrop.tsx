"use client";
import { useEffect, useRef, useState } from "react";
import { COVER, coverFiles, loadBitmap, rotate, warp, type CoverFiles, type Pt } from "./image";

const NAMES = ["левый верхний", "правый верхний", "правый нижний", "левый нижний"];
const LOUPE = 128, ZOOM = 3;

/** Drag four points to the corners of the book; the result is a straight 600×850 cover. */
export default function CoverCrop({ source, onDone, onCancel }: { source: Blob; onDone: (f: CoverFiles) => void; onCancel: () => void }) {
  const [bmp, setBmp] = useState<ImageBitmap | null>(null);
  const [pts, setPts] = useState<Pt[]>([]);
  const [drag, setDrag] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const loupe = useRef<HTMLCanvasElement>(null);
  const [scale, setScale] = useState(1);

  const reset = (b: ImageBitmap) => {
    // a book is taller than wide: start with a 600:850 frame in the middle of the photo
    const h = b.height * 0.8, w = Math.min(b.width * 0.8, (h * COVER.w) / COVER.h);
    const x = (b.width - w) / 2, y = (b.height - h) / 2;
    setPts([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]);
  };

  useEffect(() => {
    let alive = true;
    loadBitmap(source).then((b) => { if (alive) { setBmp(b); reset(b); } }).catch(() => setErr("Не удалось открыть фото. Попробуйте другое."));
    return () => { alive = false; };
  }, [source]);

  // draw the photo to fit the stage; remember the scale from picture pixels to screen pixels
  useEffect(() => {
    if (!bmp || !canvas.current || !stage.current) return;
    const fit = () => {
      const box = stage.current!.getBoundingClientRect();
      const pad = 24; // .adm-crop-stage padding, both sides
      const k = Math.min((box.width - pad) / bmp.width, (box.height - pad) / bmp.height);
      const c = canvas.current!;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      c.width = Math.round(bmp.width * k * dpr); c.height = Math.round(bmp.height * k * dpr);
      c.style.width = `${bmp.width * k}px`; c.style.height = `${bmp.height * k}px`;
      const g = c.getContext("2d")!;
      g.imageSmoothingQuality = "high";
      g.drawImage(bmp, 0, 0, c.width, c.height);
      setScale(k);
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [bmp]);

  const toPicture = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(bmp!.width, (e.clientX - r.left) / scale)),
      y: Math.max(0, Math.min(bmp!.height, (e.clientY - r.top) / scale)),
    };
  };

  const drawLoupe = (p: Pt) => {
    const c = loupe.current;
    if (!c || !bmp) return;
    const g = c.getContext("2d")!;
    const size = LOUPE / ZOOM / scale; // picture pixels shown in the loupe
    g.clearRect(0, 0, LOUPE, LOUPE);
    g.imageSmoothingQuality = "high";
    g.drawImage(bmp, p.x - size / 2, p.y - size / 2, size, size, 0, 0, LOUPE, LOUPE);
    g.strokeStyle = "#fff"; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(LOUPE / 2, 0); g.lineTo(LOUPE / 2, LOUPE); g.moveTo(0, LOUPE / 2); g.lineTo(LOUPE, LOUPE / 2); g.stroke();
  };

  const move = (e: React.PointerEvent) => {
    if (drag == null || !bmp) return;
    const p = toPicture(e);
    setPts((ps) => ps.map((q, i) => (i === drag ? p : q)));
    drawLoupe(p);
  };

  const done = async () => {
    if (!bmp) return;
    setBusy(true);
    try { onDone(await coverFiles(warp(bmp, pts))); }
    catch (e) { setErr(e instanceof Error ? e.message : "Не получилось"); setBusy(false); }
  };

  const poly = pts.map((p) => `${p.x * scale},${p.y * scale}`).join(" ");
  // the loupe sits in the corner away from the finger
  const loupeLeft = drag != null && pts[drag] && pts[drag].x * scale < (canvas.current?.clientWidth ?? 0) / 2 ? false : true;

  return (
    <div className="adm-crop" role="dialog" aria-modal="true" aria-label="Обложка по углам">
      <div className="adm-crop-head">
        <p>Перетащите четыре точки к углам обложки</p>
      </div>
      <div className="adm-crop-stage" ref={stage}>
        {err && <p className="adm-crop-err">{err}</p>}
        {bmp && (
          <div
            className="adm-crop-pic" onPointerMove={move} onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}
            onPointerDown={(e) => {
              // a tap anywhere on the photo brings the nearest corner there
              if ((e.target as HTMLElement).closest(".adm-crop-dot")) return;
              const p = toPicture(e);
              const i = pts.reduce((best, q, k) => (Math.hypot(q.x - p.x, q.y - p.y) < Math.hypot(pts[best].x - p.x, pts[best].y - p.y) ? k : best), 0);
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag(i);
              setPts((ps) => ps.map((q, k) => (k === i ? p : q)));
              drawLoupe(p);
            }}
          >
            <canvas ref={canvas} />
            <svg className="adm-crop-svg" width={bmp.width * scale} height={bmp.height * scale} aria-hidden="true">
              <defs>
                <mask id="adm-crop-mask">
                  <rect width="100%" height="100%" fill="#fff" />
                  <polygon points={poly} fill="#000" />
                </mask>
              </defs>
              <rect width="100%" height="100%" fill="rgba(10,20,26,0.55)" mask="url(#adm-crop-mask)" />
              <polygon points={poly} fill="none" stroke="#fff" strokeWidth="1.5" />
            </svg>
            {pts.map((p, i) => (
              <button
                key={i} type="button" className="adm-crop-dot" aria-label={`${NAMES[i]} угол`}
                style={{ left: p.x * scale, top: p.y * scale }}
                aria-pressed={drag === i}
                onPointerDown={(e) => { e.preventDefault(); (e.currentTarget.parentElement as HTMLElement).setPointerCapture(e.pointerId); setDrag(i); drawLoupe(p); }}
              />
            ))}
            <canvas ref={loupe} width={LOUPE} height={LOUPE} className={`adm-loupe${drag != null ? " is-on" : ""}${loupeLeft ? " is-left" : ""}`} aria-hidden="true" />
          </div>
        )}
      </div>
      <div className="adm-crop-keys">
        <button type="button" className="btn btn-glass btn-sm" onClick={onCancel}>Отмена</button>
        <button type="button" className="btn btn-glass btn-sm" disabled={!bmp} onClick={async () => { if (bmp) { const r = await rotate(bmp); setBmp(r); reset(r); } }}>Повернуть</button>
        <button type="button" className="btn btn-glass btn-sm" disabled={!bmp} onClick={() => bmp && reset(bmp)}>Сбросить</button>
        <button type="button" className="btn btn-light btn-sm" disabled={!bmp || busy} onClick={done}>{busy ? "Выравниваю…" : "Готово"}</button>
      </div>
    </div>
  );
}
