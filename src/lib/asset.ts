const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
/** Prefix a public/ path with the deploy base path. */
export const asset = (p: string) => `${base}/${p.replace(/^\//, "")}`;
export const coverSrc = (slug: string) => asset(`covers/${slug}.webp`);
