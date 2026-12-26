import HomeButton from "@/components/HomeButton";
import type { Metadata } from "next";
import { settings } from "@/lib/data";
import { tgBotLink, waLink } from "@/lib/links";
import { BellIcon, ChatIcon, TelegramIcon } from "@/components/Icons";

export const metadata: Metadata = {
  title: "Контакты",
  description: "Связаться с магазином KHAS BOOK: WhatsApp, Telegram-канал, бот уведомлений о поступлении книг.",
  alternates: { canonical: "/contacts/" },
};

const phone = (d: string) => {
  const n = d.replace(/\D/g, "");
  return n.length === 11 ? `+${n[0]} ${n.slice(1, 4)} ${n.slice(4, 7)}-${n.slice(7, 9)}-${n.slice(9)}` : `+${n}`;
};

export default function ContactsPage() {
  return (
    <div className="wrap page text-page">
      <HomeButton />
      <h1 className="page-title">Контакты</h1>
      <ul className="contacts">
        <li>
          <ChatIcon />
          <div>
            <h2>WhatsApp</h2>
            <p>Заказы, вопросы о книгах, поиск редких изданий.</p>
            <a className="btn btn-outline btn-sm" href={waLink("Ассаляму алейкум!")} target="_blank" rel="noopener">{phone(settings.whatsapp)}</a>
          </div>
        </li>
        <li>
          <TelegramIcon />
          <div>
            <h2>Telegram-канал</h2>
            <p>Новинки и поступления раньше всех.</p>
            <a className="btn btn-outline btn-sm" href={settings.telegramChannel} target="_blank" rel="noopener">{settings.telegramChannel.replace("https://", "")}</a>
          </div>
        </li>
        <li>
          <BellIcon />
          <div>
            <h2>Бот уведомлений</h2>
            <p>Пришлёт сообщение с ценой, как только нужная книга появится.</p>
            <a className="btn btn-outline btn-sm" href={tgBotLink()} target="_blank" rel="noopener">@{settings.telegramBot}</a>
          </div>
        </li>
        {settings.email && (
          <li>
            <ChatIcon />
            <div><h2>Почта</h2><a className="btn btn-outline btn-sm" href={`mailto:${settings.email}`}>{settings.email}</a></div>
          </li>
        )}
      </ul>
    </div>
  );
}
