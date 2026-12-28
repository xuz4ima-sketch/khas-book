"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Api, AuthError, type Content } from "./api";
import InstallButton from "@/components/InstallButton";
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

  const botUser = botName.replace(/[^A-Za-z0-9_]/g, "");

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
              <TelegramLogin api={api} bot={botUser} onIn={() => { setLoginErr(""); setPhase("in"); }} />
              <AppHint className="adm-gate-app" text="Поставьте эту страницу на главный экран и войдите уже из приложения «Админка»: на iPhone вход в браузере туда не переносится." />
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
          <AppBanner />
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
              <AppHint className="adm-more-app" text="Админка на главном экране открывается сразу, как приложение, и вход в ней не теряется." />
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

/* ── login from the home screen app and the hint to put it there ── */

const PAIR_POLL = 2500;
const mobile = () => /iPhone|iPad|iPod|Android/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const standalone = () => !!(navigator as Navigator & { standalone?: boolean }).standalone || matchMedia("(display-mode: standalone)").matches;

/**
 * «Войти через Telegram»: works where a link from the bot cannot reach, the app on the home screen.
 * A code waits on the server; the button opens the bot with it, the owner taps «Войти» there, and this page,
 * asking every few seconds (and at once on coming back), gets the session. See bot/src/auth.js.
 */
function TelegramLogin({ api, bot, onIn }: { api: Api; bot: string; onIn: () => void }) {
  const [pair, setPair] = useState<{ code: string; secret: string; until: number } | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [err, setErr] = useState("");
  const [tg, setTg] = useState(false);
  useEffect(() => setTg(mobile()), []);

  const fresh = useCallback(async () => {
    setWaiting(false);
    try { const p = await api.pair(); setPair({ code: p.code, secret: p.secret, until: Date.now() + p.ttl }); setErr(""); }
    catch (e) { setPair(null); setErr(errText(e)); }
  }, [api]);
  useEffect(() => { fresh(); }, [fresh]);

  // the code lives 10 minutes: take a new one a little before that
  useEffect(() => {
    if (!pair) return;
    const t = window.setTimeout(fresh, Math.max(0, pair.until - Date.now() - 15_000));
    return () => window.clearTimeout(t);
  }, [pair, fresh]);

  const onInRef = useRef(onIn);
  onInRef.current = onIn;
  useEffect(() => {
    if (!pair || !waiting) return;
    let stop = false, busy = false, timer = 0;
    const tick = async () => {
      window.clearTimeout(timer);
      if (stop || busy) return;
      if (document.visibilityState === "visible") {
        busy = true;
        try { if (await api.pairCheck(pair.secret)) { if (!stop) onInRef.current(); return; } }
        catch (e) { if (!stop && (e as { data?: { expired?: boolean } }).data?.expired) { setErr((e as Error).message); fresh(); return; } }
        finally { busy = false; }
      }
      if (!stop) timer = window.setTimeout(tick, PAIR_POLL);
    };
    const back = () => { if (document.visibilityState === "visible") tick(); };
    timer = window.setTimeout(tick, PAIR_POLL);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => { stop = true; window.clearTimeout(timer); document.removeEventListener("visibilitychange", back); window.removeEventListener("focus", back); };
  }, [api, pair, waiting, fresh]);

  if (!bot) return <p className="adm-muted">В настройках сайта не указан бот (settings.telegramBot).</p>;
  const start = pair ? `a_${pair.code}` : "";
  const web = `https://t.me/${bot}?start=${start}`;
  // in the home screen app an https link to t.me opens a browser page first; tg:// goes straight to Telegram
  const href = tg ? `tg://resolve?domain=${bot}&start=${start}` : web;

  return (
    <>
      {err && <p className="adm-alert">{err}</p>}
      <p className="adm-muted">Входа по паролю нет. Нажмите кнопку — откроется бот, там нажмите «Войти». Вход сохранится на этом устройстве, пока вы пользуетесь админкой.</p>
      {pair ? (
        <a className="btn btn-primary" href={href} {...(!tg && { target: "_blank", rel: "noopener" })} onClick={() => setWaiting(true)}>Войти через Telegram</a>
      ) : (
        <button className="btn btn-primary" disabled={!err} onClick={fresh}>{err ? "Попробовать ещё раз" : "Готовим вход…"}</button>
      )}
      {waiting && pair && (
        <div className="adm-pair" role="status">
          <p>Ждём подтверждения. Бот покажет код <b>{pair.code.slice(0, 4)} {pair.code.slice(4)}</b> — нажмите там «Войти» и вернитесь сюда.</p>
          <a href={web} target="_blank" rel="noopener">Telegram не открылся?</a>
        </div>
      )}
      <p className="adm-muted adm-small">Или напишите боту <b>/admin</b> — он пришлёт ссылку для входа.</p>
    </>
  );
}

const installWords = {
  label: "Поставить на главный экран",
  title: "Админка на главном экране",
  what: "эту страницу",
  last: "Откройте «Админку» с главного экрана. Попросит войти — нажмите «Войти через Telegram».",
};

/** Text + install button, shown only where the browser can put the page on the home screen and it is not there yet. */
function AppHint({ text, className }: { text: string; className: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => setShow(!standalone()), []);
  if (!show) return null;
  return (
    <div className={`adm-app ${className}`}>
      <p>{text}</p>
      <InstallButton className="btn btn-ghost btn-sm" {...installWords} />
    </div>
  );
}

const HIDE = "khas:admin-app-hint";
/** Once logged in in a browser: a reminder at the top, until it is installed or closed. */
function AppBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => { try { setShow(!standalone() && !localStorage.getItem(HIDE)); } catch {} }, []);
  if (!show) return null;
  return (
    <div className="adm-app adm-app-banner">
      <p><b>Админка как приложение.</b> Поставьте её на главный экран: открывается сразу, вход не теряется.</p>
      <InstallButton className="btn btn-primary btn-sm" {...installWords} label="Поставить" />
      <button className="adm-app-x" aria-label="Скрыть" onClick={() => { try { localStorage.setItem(HIDE, "1"); } catch {} setShow(false); }}>×</button>
    </div>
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
