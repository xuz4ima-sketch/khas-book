import Link from "next/link";
import { settings } from "@/lib/data";

export default function Footer() {
  return (
    <footer className="footer">
      <div className="wrap">
        <div className="footer-grid">
          <div>
            <div className="logo" style={{ display: "inline-block" }}>KHAS BOOK</div>
            <p className="muted" style={{ marginTop: 14, maxWidth: "34ch" }}>
              Исламские книги с доставкой по России и бесплатная библиотека для чтения и прослушивания.
            </p>
          </div>
          <div>
            <h4>Магазин</h4>
            <ul>
              <li><Link href="/catalog/">Каталог</Link></li>
              <li><Link href="/catalog/?sort=new">Новинки</Link></li>
              <li><Link href="/favorites/">Избранное</Link></li>
              <li><Link href="/cart/">Корзина</Link></li>
            </ul>
          </div>
          <div>
            <h4>Библиотека</h4>
            <ul>
              <li><Link href="/library/?type=pdf">Читать онлайн</Link></li>
              <li><Link href="/library/?type=audio">Слушать</Link></li>
            </ul>
          </div>
          <div>
            <h4>Покупателям</h4>
            <ul>
              <li><Link href="/about/">О нас</Link></li>
              <li><Link href="/delivery/">Доставка и оплата</Link></li>
              <li><Link href="/contacts/">Контакты</Link></li>
              <li><a href={settings.telegramChannel} target="_blank" rel="noopener">Telegram-канал</a></li>
            </ul>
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
