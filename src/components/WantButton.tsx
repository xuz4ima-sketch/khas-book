"use client";
import { useState } from "react";
import { Sheet } from "./BookActions";
import { BellIcon, ChatIcon, TelegramIcon } from "./Icons";
import { goal } from "@/lib/metrika";
import { botApi, tgWantLink, waLink } from "@/lib/links";

type Step = { kind: "form" } | { kind: "sending" } | { kind: "ready"; link: string } | { kind: "offline" };

/**
 * «Ищу книгу»: a book that is not on the site. The request is stored by the shop's server, then the bot
 * links it to the person's Telegram (/start w_<token>) and writes as soon as a matching book appears on the
 * site. Without the server the bot itself asks for the title.
 */
export default function WantButton({ query = "", className = "btn btn-primary" }: { query?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(query);
  const [step, setStep] = useState<Step>({ kind: "form" });
  const [error, setError] = useState("");

  const start = () => { setText(query); setStep({ kind: "form" }); setError(""); setOpen(true); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = text.trim();
    if (q.length < 3) { setError("Напишите название книги или автора"); return; }
    setError("");
    if (!botApi) { setStep({ kind: "offline" }); return; }
    setStep({ kind: "sending" });
    try {
      const res = await fetch(`${botApi}/api/want`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: q }),
        signal: AbortSignal.timeout(10_000),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.token === "string") { setStep({ kind: "ready", link: tgWantLink(data.token) }); return; }
      if (res.status === 400) { setStep({ kind: "form" }); setError("Напишите название книги или автора"); return; }
    } catch { /* offline or the server is down */ }
    setStep({ kind: "offline" });
  };

  return (
    <>
      <button className={className} onClick={start}>
        <BellIcon /> Сообщить, когда появится
      </button>
      {open && (
        <Sheet onClose={() => setOpen(false)} label="Ищу книгу">
          <h2>Ищем книгу для вас</h2>
          {step.kind === "ready" ? (
            <>
              <p>Запрос сохранён. Откройте бота в Telegram и нажмите «Запустить» — как только такая книга появится на сайте, бот сразу пришлёт ссылку.</p>
              <div className="sheet-actions">
                <a className="btn btn-primary" href={step.link} target="_blank" rel="noopener" onClick={() => { goal("want", { channel: "telegram" }); setOpen(false); }}>
                  <TelegramIcon /> Открыть Telegram
                </a>
              </div>
            </>
          ) : step.kind === "offline" ? (
            <>
              <p>Не удалось сохранить запрос. Откройте бота и напишите ему название — или попросите нас в WhatsApp.</p>
              <div className="sheet-actions">
                <a className="btn btn-primary" href={tgWantLink()} target="_blank" rel="noopener" onClick={() => goal("want", { channel: "telegram" })}>
                  <TelegramIcon /> Открыть бота
                </a>
                <a className="btn btn-ghost" href={waLink(`Здравствуйте! Сообщите, пожалуйста, когда появится книга: ${text.trim()}`)} target="_blank" rel="noopener" onClick={() => goal("want", { channel: "whatsapp" })}>
                  <ChatIcon /> Попросить в WhatsApp
                </a>
              </div>
            </>
          ) : (
            <form onSubmit={submit} noValidate>
              <p>Напишите название и автора. Как только такая книга появится на сайте, бот в Telegram пришлёт сообщение со ссылкой — раньше, чем о ней узнают в канале.</p>
              <div className="field" style={{ marginTop: 18 }}>
                <label htmlFor="want-q">Название и автор</label>
                <input
                  id="want-q" value={text} onChange={(e) => setText(e.target.value)} maxLength={120}
                  placeholder="Например: Рияд ас-Салихин, ан-Навави" autoComplete="off" enterKeyHint="send"
                  aria-invalid={!!error} aria-describedby={error ? "want-err" : undefined}
                />
                {error && <p className="field-error" id="want-err" role="alert">{error}</p>}
              </div>
              <div className="sheet-actions">
                <button className="btn btn-primary" type="submit" disabled={step.kind === "sending"}>
                  <TelegramIcon /> {step.kind === "sending" ? "Сохраняем…" : "Продолжить в Telegram"}
                </button>
              </div>
              <p className="sheet-foot">Один запрос — все экземпляры: если книгу раскупят, сообщим и о следующей. Убрать запрос — командой /list в боте.</p>
            </form>
          )}
        </Sheet>
      )}
    </>
  );
}
