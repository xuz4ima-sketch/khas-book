import type { Metadata } from "next";
import CartView from "@/components/CartView";
import { books, settings } from "@/lib/data";

export const metadata: Metadata = {
  title: "Корзина",
  robots: { index: false },
  alternates: { canonical: "/cart/" },
};

export default function CartPage() {
  const catalog = books.map((b) => ({ slug: b.slug, title: b.title, author: b.author, price: b.price, stock: b.stock }));
  return (
    <CartView
      catalog={catalog}
      whatsapp={settings.whatsapp}
      deliveries={settings.deliveries}
      botApi={settings.botApi}
      botName={settings.telegramBot}
      turnstileSiteKey={settings.turnstileSiteKey}
    />
  );
}
