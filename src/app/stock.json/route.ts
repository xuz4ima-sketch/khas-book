import { existsSync } from "node:fs";
import { join } from "node:path";
import { books, genres, settings } from "@/lib/data";

export const dynamic = "force-static";

/**
 * Public stock list for the bot Worker: it polls this file to message subscribers when a book comes back,
 * to offer new books for the channel, and to see which commit the published site was built from (build).
 */
export function GET() {
  const tg = (slug: string) => (existsSync(join(process.cwd(), "public", "covers", "tg", `${slug}.jpg`)) ? `covers/tg/${slug}.jpg` : "");
  return Response.json({
    site: settings.siteUrl,
    build: process.env.GITHUB_SHA || process.env.VERCEL_GIT_COMMIT_SHA || "dev",
    whatsapp: settings.whatsapp,
    deliveries: settings.deliveries,
    genres: genres.map((g) => ({ slug: g.slug, title: g.title })),
    books: books.map((b) => ({
      slug: b.slug, title: b.title, author: b.author, price: b.price, stock: b.stock,
      genre: b.genre, excerpt: b.excerpt, tgPhoto: tg(b.slug),
    })),
  });
}
