import { asset } from "@/lib/asset";

export const dynamic = "force-static";

/**
 * The web app manifest: with it the shop installs on a phone's home screen as an app.
 * A plain route and not app/manifest.ts, so that /admin/ can link its own instead (admin/manifest.webmanifest):
 * a home screen icon made there must open the admin panel, not the shop's start page.
 */
export function GET() {
  const icon = (name: string, size: number, purpose: string) => ({ src: asset(`icons/${name}.png`), sizes: `${size}x${size}`, type: "image/png", purpose });
  return Response.json({
    id: asset(""),
    name: "KHAS BOOK — исламские книги",
    short_name: "KHAS BOOK",
    description: "Исламские книги с доставкой по России и бесплатная библиотека.",
    lang: "ru",
    start_url: asset(""),
    scope: asset(""),
    display: "standalone",
    background_color: "#203d4d",
    theme_color: "#203d4d",
    categories: ["books", "shopping", "education"],
    icons: [icon("icon-192", 192, "any"), icon("icon-512", 512, "any"), icon("maskable-512", 512, "maskable")],
    shortcuts: [
      { name: "Каталог", url: asset("catalog/") },
      { name: "Библиотека", url: asset("library/") },
      { name: "Корзина", url: asset("cart/") },
    ],
  }, { headers: { "Content-Type": "application/manifest+json" } });
}
