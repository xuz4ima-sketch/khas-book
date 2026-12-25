const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
/** Prefix a public/ path with the deploy base path. */
export const asset = (p: string) => `${base}/${p.replace(/^\//, "")}`;
export const coverSrc = (slug: string) => asset(`covers/${slug}.webp`);
/** 360px-wide copy of the cover (public/covers/sm/, made by scripts/make-thumbs.mjs): cards never need the full 600px file */
export const coverSm = (slug: string) => asset(`covers/sm/${slug}.webp`);
export const coverSet = (slug: string) => `${coverSm(slug)} 360w, ${coverSrc(slug)} 600w`;
