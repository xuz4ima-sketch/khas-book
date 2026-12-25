"use client";
import { useState } from "react";
import { asset, coverSm, coverSrc } from "@/lib/asset";

export default function BookGallery({ slug, title, photos, out }: { slug: string; title: string; photos: string[]; out: boolean }) {
  const items = [{ src: coverSrc(slug), thumb: coverSm(slug), label: "Обложка", isCover: true }, ...photos.map((p) => ({ src: asset(p), thumb: asset(p), label: "Фото экземпляра", isCover: false }))];
  const [i, setI] = useState(0);
  const cur = items[i];
  return (
    <div className="book-gallery">
      <div className="book-stage">
        {cur.isCover ? (
          <div className={out ? "cover cover-out" : "cover"}>
            <img src={cur.src} alt={`Обложка книги «${title}»`} width={600} height={850} fetchPriority="high" />
          </div>
        ) : (
          <img className="photo" src={cur.src} alt={`«${title}»: фото экземпляра`} width={600} height={850} />
        )}
      </div>
      {items.length > 1 && (
        <div className="thumbs">
          {items.map((it, k) => (
            <button key={it.src} className="thumb" aria-pressed={k === i} aria-label={it.label} onClick={() => setI(k)}>
              <img src={it.thumb} alt="" width={600} height={850} loading="lazy" decoding="async" />
            </button>
          ))}
          <span className="thumb-caption">{cur.label}</span>
        </div>
      )}
    </div>
  );
}
