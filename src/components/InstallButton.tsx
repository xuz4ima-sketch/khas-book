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
 * «Установить приложение»: the shop on the home screen. Chrome, Edge and the like show their own install
 * window; an iPhone has none, so there (and in other Android browsers) a sheet tells which buttons to press.
 * Not shown inside the installed app and on computers whose browser cannot install sites.
 */
export default function InstallButton({ className }: { className: string }) {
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
      <button type="button" className={className} onClick={click}><InstallIcon /> Установить приложение</button>
      {open && createPortal(
        <div className="install-layer">
          <Sheet onClose={close} label="Установить приложение">
            <h2>KHAS BOOK на главном экране</h2>
            {way === "ios" ? (
              <>
                <ol className="install-steps">
                  <li>Нажмите «Поделиться» — квадрат со стрелкой вверх. Если его не видно, сначала нажмите «⋯».</li>
                  <li>Прокрутите список и выберите «На экран „Домой“».</li>
                  <li>Нажмите «Добавить».</li>
                </ol>
                <p className="sheet-foot">Нет такого пункта? Откройте сайт в Safari: внутри Telegram, WhatsApp и Instagram он может не показываться.</p>
              </>
            ) : (
              <>
                <ol className="install-steps">
                  <li>Откройте меню браузера — «⋮» или «☰».</li>
                  <li>Выберите «Установить приложение» или «Добавить на главный экран».</li>
                  <li>Подтвердите установку.</li>
                </ol>
                <p className="sheet-foot">Нет такого пункта? Откройте сайт в Chrome: внутри Telegram, WhatsApp и Instagram он может не показываться.</p>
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
