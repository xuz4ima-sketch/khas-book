import HomeButton from "@/components/HomeButton";
import type { Metadata } from "next";
import Link from "next/link";
import { deliveries, shippingNames } from "@/lib/data";
import { needsAddress } from "@/lib/order";

export const metadata: Metadata = {
  title: "Доставка и оплата",
  description: `Отправляем по всей стране: ${shippingNames()}. Стоимость доставки сообщаем в WhatsApp, оплата переводом или по СБП после подтверждения заказа.`,
  alternates: { canonical: "/delivery/" },
};

const STEPS = [
  ["Корзина", "Соберите книги в корзину и заполните короткую форму: имя, телефон, адрес."],
  ["WhatsApp", "Заказ сразу получит менеджер, а в WhatsApp откроется готовое сообщение — нажмите «Отправить», чтобы продолжить разговор."],
  ["Подтверждение", "Менеджер проверит наличие и напишет стоимость доставки до вашего города."],
  ["Оплата", "Оплачиваете переводом или по СБП. После оплаты отправляем заказ и присылаем трек-номер."],
];

export default function DeliveryPage() {
  return (
    <div className="wrap page text-page">
      <HomeButton />
      <h1 className="page-title">Доставка и оплата</h1>
      <ol className="steps">
        {STEPS.map(([t, d], i) => (
          <li key={t}><span className="steps-n">{i + 1}</span><div><h2>{t}</h2><p>{d}</p></div></li>
        ))}
      </ol>
      <div className="prose">
        <h2>Способы доставки</h2>
        <dl className="specs">
          {deliveries().map((d) => (
            <div key={d.id}>
              <dt>{d.label}</dt>
              <dd>{needsAddress(d) ? `При заказе укажите: ${d.address.charAt(0).toLowerCase()}${d.address.slice(1)}.` : "Заберёте заказ сами: адрес пришлём после подтверждения."}</dd>
            </div>
          ))}
        </dl>
        <p>Стоимость зависит от веса посылки и города, поэтому её называет менеджер после оформления заказа. Сроки — обычно от 3 до 10 дней.</p>
        <h2>Оплата</h2>
        <p>Переводом на карту или по СБП после того, как менеджер подтвердит заказ. Оплачивать что-либо до подтверждения не нужно.</p>
        <h2>Б/у и редкие книги</h2>
        <p>Состояние каждого б/у экземпляра описано на странице книги, там же есть его фото. Если хотите больше фотографий — попросите в WhatsApp перед оплатой.</p>
      </div>
      <div className="text-actions"><Link href="/cart/" className="btn btn-primary">Перейти в корзину</Link></div>
    </div>
  );
}
