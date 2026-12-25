import type { Metadata } from "next";
import OrderCheck from "@/components/OrderCheck";
import { books } from "@/lib/data";

export const metadata: Metadata = {
  title: "Проверка заказа",
  robots: { index: false, follow: false },
};

export default function OrderPage() {
  const catalog = books.map((b) => ({ slug: b.slug, title: b.title, author: b.author, price: b.price, stock: b.stock }));
  return <OrderCheck catalog={catalog} />;
}
