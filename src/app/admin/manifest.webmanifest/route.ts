import { asset } from "@/lib/asset";

export const dynamic = "force-static";

/**
 * The admin panel's own manifest: put on the home screen from /admin/, it is a separate app «Админка»
 * that opens straight on the panel, full screen, with the shop's icon. The owner logs in once inside it
 * («Войти через Telegram», see bot/src/auth.js) and stays logged in while using it.
 */
export function GET() {
  const icon = (name: string, size: number, purpose: string) => ({ src: asset(`icons/${name}.png`), sizes: `${size}x${size}`, type: "image/png", purpose });
  return Response.json({
    id: asset("admin/"),
    name: "KHAS BOOK — админка",
    short_name: "Админка",
    description: "Заказы, книги и витрина магазина KHAS BOOK.",
    lang: "ru",
    start_url: asset("admin/"),
    scope: asset("admin/"),
    display: "standalone",
    background_color: "#203d4d",
    theme_color: "#203d4d",
    icons: [icon("icon-192", 192, "any"), icon("icon-512", 512, "any"), icon("maskable-512", 512, "maskable")],
  }, { headers: { "Content-Type": "application/manifest+json" } });
}
