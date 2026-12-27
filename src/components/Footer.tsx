import Link from "next/link";
import { settings } from "@/lib/data";
import { tgNewsLink, waLink } from "@/lib/links";
import InstallButton from "./InstallButton";
import { TelegramIcon, WhatsAppIcon } from "./Icons";

/* compact: two short link columns side by side even on a phone, and the messengers on the right */
export default function Footer() {
  return (
    <footer className="footer">
      <div className="wrap">
        <div className="footer-grid">
          <div className="footer-brand">
            <div className="logo">KHAS BOOK</div>
            <p className="muted">Исламские книги с доставкой по всей России.</p>
          </div>
          <nav className="footer-links" aria-label="Разделы сайта">
            <div>
              <h4>Магазин</h4>
              <ul>
                <li><Link href="/catalog/">Каталог</Link></li>
                <li><Link href="/catalog/?sort=new">Новинки</Link></li>
                <li><Link href="/library/">Библиотека</Link></li>
                <li><Link href="/favorites/">Избранное</Link></li>
              </ul>
            </div>
            <div>
              <h4>Покупателям</h4>
              <ul>
                <li><Link href="/about/">О нас</Link></li>
                <li><Link href="/delivery/">Доставка и оплата</Link></li>
                <li><Link href="/contacts/">Контакты</Link></li>
                <li><Link href="/cart/">Корзина</Link></li>
              </ul>
            </div>
          </nav>
          <div className="footer-social">
            <h4>Мы на связи</h4>
            <a className="btn btn-glass footer-msg" href={settings.telegramChannel} target="_blank" rel="noopener"><TelegramIcon />Telegram-канал</a>
            <a className="btn btn-light footer-msg" href={waLink("Ассаляму алейкум!")} target="_blank" rel="noopener"><WhatsAppIcon />Чат WhatsApp</a>
            <a className="btn btn-glass footer-msg footer-news" href={tgNewsLink()} target="_blank" rel="noopener"><TelegramIcon />Новинки в Telegram</a>
            <InstallButton className="btn btn-glass footer-msg footer-app" />
          </div>
        </div>
        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} KHAS BOOK</span>
          <Link href="/privacy/">Политика конфиденциальности</Link>
        </div>
      </div>
    </footer>
  );
}
