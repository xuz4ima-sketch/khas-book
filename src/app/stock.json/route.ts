import { books, settings } from "@/lib/data";

export const dynamic = "force-static";

/** Public stock list for the Telegram notification bot: it polls this file and messages subscribers when a book comes back. */
export function GET() {
  return Response.json({
    site: settings.siteUrl,
    books: books.map((b) => ({ slug: b.slug, title: b.title, author: b.author, price: b.price, stock: b.stock })),
  });
}
