import type { MetadataRoute } from "next";
import { books, library, settings } from "@/lib/data";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const u = (p: string) => `${settings.siteUrl}${process.env.NEXT_PUBLIC_BASE_PATH || ""}${p}`;
  return [
    { url: u("/"), priority: 1 },
    { url: u("/catalog/"), priority: 0.9 },
    { url: u("/library/"), priority: 0.8 },
    ...books.map((b) => ({ url: u(`/book/${b.slug}/`), priority: 0.8 })),
    ...library.map((l) => ({ url: u(l.type === "pdf" ? `/library/read/${l.slug}/` : `/library/listen/${l.slug}/`), priority: 0.6 })),
    ...["/about/", "/delivery/", "/contacts/", "/privacy/"].map((p) => ({ url: u(p), priority: 0.3 })),
  ];
}
