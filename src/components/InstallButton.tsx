"use client";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Sheet } from "./BookActions";
import { InstallIcon } from "./Icons";
import { goal } from "@/lib/metrika";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
type Way = "" | "prompt" | "ios" | "android";
/** The event can come before React wakes up, so an inline script in layout.tsx keeps it here. */
const saved = () => window as unknown as { __install?: InstallEvent | null };

function detect(): Way {
  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav.standalone || matchMedia("(display-mode: standalone)").matches) return ""; // already running as the app
  if (saved().__install) return "prompt";
  if (/iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1)) return "ios";
  return /Android/.test(nav.userAgent) ? "android" : "";
}

/**
 * «Установить приложение»: the shop on the home screen (the admin panel uses it too, with its own words). Chrome, Edge and the like show their own install
 * window; an iPhone has none, so there (and in other Android browsers) a sheet tells which buttons to press.
 * Not shown inside the installed app and on computers whose browser cannot install sites.
 */
export default function InstallButton({ className, label = "Установить приложение", title = "KHAS BOOK на главном экране", what = "сайт", last }: {
  className: string;
  label?: string;
  /** the sheet's heading */
  title?: string;
  /** what to open in Safari / Chrome when the menu item is missing */
  what?: string;
  /** one more step after «Добавить» */
  last?: string;
}) {
  const [way, setWay] = useState<Way>("");
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    const update = () => setWay(detect());
    const done = () => { saved().__install = null; setWay(""); setOpen(false); };
    update();
    window.addEventListener("khas:install", update);
    window.addEventListener("appinstalled", done);
    return () => { window.removeEventListener("khas:install", update); window.removeEventListener("appinstalled", done); };
  }, []);

  if (!way) return null;

  const click = async () => {
    const event = saved().__install;
    if (!event) { goal("install", { way }); setOpen(true); return; }
    goal("install", { way: "prompt" });
    saved().__install = null; // one event opens the window only once; the browser sends a new one later
    try { await event.prompt(); await event.userChoice; } catch { /* closed */ }
    window.dispatchEvent(new Event("khas:install"));
  };

  return (
    <>
      <button type="button" className={className} onClick={click}><InstallIcon /> {label}</button>
      {open && createPortal(
        <div className="install-layer">
          <Sheet onClose={close} label="Установить приложение">
            <h2>{title}</h2>
            {way === "ios" ? (
              <>
                <ol className="install-steps">
                  <li>Нажмите «Поделиться» — квадрат со стрелкой вверх. Если его не видно, сначала нажмите «⋯».</li>
                  <li>Прокрутите список и выберите «На экран „Домой“».</li>
                  <li>Нажмите «Добавить».</li>
                  {last && <li>{last}</li>}
                </ol>
                <p className="sheet-foot">Нет такого пункта? Откройте {what} в Safari: внутри Telegram, WhatsApp и Instagram он может не показываться.</p>
              </>
            ) : (
              <>
                <ol className="install-steps">
                  <li>Откройте меню браузера — «⋮» или «☰».</li>
                  <li>Выберите «Установить приложение» или «Добавить на главный экран».</li>
                  <li>Подтвердите установку.</li>
                  {last && <li>{last}</li>}
                </ol>
                <p className="sheet-foot">Нет такого пункта? Откройте {what} в Chrome: внутри Telegram, WhatsApp и Instagram он может не показываться.</p>
              </>
            )}
            <div className="sheet-actions"><button type="button" className="btn btn-primary" onClick={close}>Понятно</button></div>
          </Sheet>
        </div>,
        document.body,
      )}
    </>
  );
}
