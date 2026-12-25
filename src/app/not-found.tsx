import Link from "next/link";

export default function NotFound() {
  return (
    <div className="wrap page text-page not-found">
      <p className="sent-mark">Ошибка 404</p>
      <h1 className="page-title">Такой страницы нет</h1>
      <p className="page-lead">Возможно, книгу убрали из каталога или в ссылке опечатка. Попробуйте поиск или загляните в каталог.</p>
      <div className="text-actions">
        <Link href="/catalog/" className="btn btn-primary">Каталог</Link>
        <Link href="/library/" className="btn btn-ghost">Библиотека</Link>
      </div>
    </div>
  );
}
