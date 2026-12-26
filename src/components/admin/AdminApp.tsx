"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Api, AuthError, type Content } from "./api";
import Orders from "./Orders";
import Books from "./Books";
import { Genres, Library, SettingsTab, Showcase, SummaryTab } from "./Other";

type Tab = "orders" | "books" | "summary" | "more" | "showcase" | "library" | "settings" | "genres";
const MORE: { id: Tab; label: string; note: string }[] = [
  { id: "showcase", label: "Витрина", note: "Редкая, хит, новинка, «Выбор магазина»" },
  { id: "library", label: "Библиотека", note: "Бесплатные PDF и аудиокниги" },
  { id: "settings", label: "Настройки", note: "WhatsApp, Telegram, способы доставки" },
  { id: "genres", label: "Жанры", note: "Разделы каталога" },
];

type Ctx = {
  api: Api;
  content: Content | null;
  reload: () => Promise<void>;
  setContent: (c: Content) => void;
  say: (msg: string, kind?: "ok" | "err") => void;
  site: string;
  draft: string;
  clearDraft: () => void;
};
const AdminCtx = createContext<Ctx | null>(null);
export const useAdmin = () => useContext(AdminCtx)!;

export const SAVED = "Сохранено. Сайт обновится через 1–2 минуты.";

export default function AdminApp({ botApi, botName, base }: { botApi: string; botName: string; base: string }) {
  const api = useMemo(() => new Api(botApi.replace(/\/+$/, "")), [botApi]);
  const [phase, setPhase] = useState<"start" | "login" | "in" | "out">("start");
  const [loginErr, setLoginErr] = useState("");
  const [tab, setTab] = useState<Tab>("orders");
  const [content, setContent] = useState<Content | null>(null);
  const [contentErr, setContentErr] = useState("");
  const [msg, setMsg] = useState<{ text: string; kind: "ok" | "err" } | null>(null);
  const [draft, setDraft] = useState("");

  const say = useCallback((text: string, kind: "ok" | "err" = "ok") => {
    setMsg({ text, kind });
    window.setTimeout(() => setMsg((m) => (m?.text === text ? null : m)), kind === "err" ? 7000 : 4000);
  }, []);

  // the page covers the shop's own header and footer: stop the page under it from scrolling
  useEffect(() => {
    document.documentElement.classList.add("adm-open");
    return () => document.documentElement.classList.remove("adm-open");
  }, []);

  // #t=<one-time token>&draft=<id> from the bot: trade the token for a session, drop it from the address bar
  useEffect(() => {
    if (!botApi) { setPhase("out"); return; }
    const h = new URLSearchParams(location.hash.slice(1));
    const token = h.get("t"), d = h.get("draft");
    if (d && /^[2-9a-hjkmnp-z]{8}$/.test(d)) { setDraft(d); setTab("books"); }
    history.replaceState(null, "", location.pathname + (d ? `#draft=${d}` : ""));
    if (token) {
      setPhase("login");
      api.login(token).then(() => setPhase("in")).catch((e) => { setLoginErr(e.message); setPhase(api.session ? "in" : "out"); });
    } else setPhase(api.session ? "in" : "out");
  }, [api, botApi]);

  const reload = useCallback(async () => {
    try { setContent(await api.content()); setContentErr(""); }
    catch (e) {
      if (e instanceof AuthError) { setPhase("out"); setLoginErr(e.message); return; }
      setContentErr(e instanceof Error ? e.message : "Не удалось загрузить данные");
    }
  }, [api]);
  useEffect(() => { if (phase === "in") reload(); }, [phase, reload]);

  // any request that finds the session gone sends the owner back to the login screen
  useEffect(() => {
    const on = (e: PromiseRejectionEvent) => { if (e.reason instanceof AuthError) setPhase("out"); };
    window.addEventListener("unhandledrejection", on);
    return () => window.removeEventListener("unhandledrejection", on);
  }, []);

  const bot = `https://t.me/${botName.replace(/[^A-Za-z0-9_]/g, "")}`;

  if (phase !== "in") {
    return (
      <div className="adm adm-gate">
        <div className="adm-gate-box">
          <p className="adm-kicker">KHAS BOOK</p>
          <h1 className="adm-h1">Админка</h1>
          {phase === "start" || phase === "login" ? <p className="adm-muted">Входим…</p> : !botApi ? (
            <p className="adm-muted">Бот ещё не подключён: в настройках сайта нет адреса сервера (settings.botApi). Запуск описан в bot/README.md.</p>
          ) : (
            <>
              {loginErr && <p className="adm-alert">{loginErr}</p>}
              <p className="adm-muted">Входа по паролю нет. Напишите боту команду <b>/admin</b> — он пришлёт ссылку. Вход сохранится на этом устройстве на 30 дней.</p>
              <a className="btn btn-primary" href={bot} target="_blank" rel="noopener">Открыть бота</a>
            </>
          )}
          <a className="adm-back" href={`${base}/`}>На сайт</a>
        </div>
      </div>
    );
  }

  const ctx: Ctx = { api, content, reload, setContent, say, site: base, draft, clearDraft: () => { setDraft(""); history.replaceState(null, "", location.pathname); } };
  const inMore = MORE.some((m) => m.id === tab);
  const nav: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "orders", label: "Заказы", icon: <IcoOrders /> },
    { id: "books", label: "Книги", icon: <IcoBooks /> },
    { id: "summary", label: "Сводка", icon: <IcoChart /> },
    { id: "more", label: "Ещё", icon: <IcoMore /> },
  ];

  return (
    <AdminCtx.Provider value={ctx}>
      <div className="adm">
        <header className="adm-top">
          <div className="adm-top-in">
            {inMore ? <button className="adm-top-back" onClick={() => setTab("more")} aria-label="Назад">‹</button> : null}
            <span className="adm-top-title">{[...nav, ...MORE].find((n) => n.id === tab)?.label}</span>
            <a className="adm-top-site" href={`${base}/`} target="_blank" rel="noopener">Сайт ↗</a>
          </div>
        </header>
        <main className="adm-main">
          {contentErr && tab !== "orders" && tab !== "summary" && (
            <div className="adm-alert">{contentErr} <button className="btn btn-ghost btn-sm" onClick={reload}>Повторить</button></div>
          )}
          {tab === "orders" && <Orders />}
          {tab === "books" && <Books />}
          {tab === "summary" && <SummaryTab />}
          {tab === "showcase" && <Showcase />}
          {tab === "library" && <Library />}
          {tab === "settings" && <SettingsTab />}
          {tab === "genres" && <Genres />}
          {tab === "more" && (
            <div className="adm-more">
              {MORE.map((m) => (
                <button key={m.id} className="adm-more-row" onClick={() => setTab(m.id)}>
                  <span><b>{m.label}</b><small>{m.note}</small></span><span aria-hidden="true">›</span>
                </button>
              ))}
              <button className="btn btn-ghost adm-logout" onClick={async () => {
                if (!confirm("Выйти из админки на всех устройствах?")) return;
                try { await api.logout(); } catch { /* the session is dropped anyway */ }
                api.session = ""; setPhase("out");
              }}>Выйти на всех устройствах</button>
            </div>
          )}
        </main>
        <nav className="adm-nav" aria-label="Разделы">
          {nav.map((n) => (
            <button key={n.id} aria-current={tab === n.id || (n.id === "more" && inMore) ? "page" : undefined} onClick={() => setTab(n.id)}>
              {n.icon}<span>{n.label}</span>
            </button>
          ))}
        </nav>
        {msg && <div className={`adm-toast${msg.kind === "err" ? " is-err" : ""}`} role="status" onClick={() => setMsg(null)}>{msg.text}</div>}
      </div>
    </AdminCtx.Provider>
  );
}

/* ── small helpers shared by the tabs ── */

export const errText = (e: unknown) => (e instanceof Error ? e.message : "Не получилось");

export function useBusy() {
  const [busy, setBusy] = useState(false);
  const run = async <T,>(f: () => Promise<T>) => { setBusy(true); try { return await f(); } finally { setBusy(false); } };
  return [busy, run] as const;
}

const s = { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
const IcoOrders = () => <svg {...s}><path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2z" /><path d="M9 8.5h6M9 12h6" /></svg>;
const IcoBooks = () => <svg {...s}><path d="M5 4.5h4v15H5zM10 4.5h4v15h-4z" /><path d="m15.2 5.6 3.8-1 3 14.6-3.8 1z" /></svg>;
const IcoChart = () => <svg {...s}><path d="M4 20h16" /><path d="M7 16v-5M12 16V7M17 16v-8" /></svg>;
const IcoMore = () => <svg {...s}><circle cx="6" cy="12" r="1.3" /><circle cx="12" cy="12" r="1.3" /><circle cx="18" cy="12" r="1.3" /></svg>;
