/** Telegram Bot API. TG_API in env points it at a stub in tests and local runs. */

const base = (env) => String(env.TG_API || "https://api.telegram.org").replace(/\/+$/, "");

export async function tg(env, method, body) {
  try {
    const res = await fetch(`${base(env)}/bot${env.BOT_TOKEN}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return await res.json();
  } catch (e) {
    return { ok: false, description: String(e?.message || e) };
  }
}

export function send(env, chat, text, extra = {}) {
  return tg(env, "sendMessage", { chat_id: chat, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extra });
}

export function edit(env, chat, messageId, text, extra = {}) {
  return tg(env, "editMessageText", { chat_id: chat, message_id: messageId, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extra });
}

export const answer = (env, id, text) => tg(env, "answerCallbackQuery", { callback_query_id: id, ...(text && { text }) });

/** Downloads a file the bot received (a photo for a book draft). Returns a Response or null. */
export async function downloadFile(env, fileId) {
  const info = await tg(env, "getFile", { file_id: fileId });
  const path = info?.result?.file_path;
  if (!info.ok || typeof path !== "string" || !/^[\w./-]{1,200}$/.test(path)) return null;
  const res = await fetch(`${base(env)}/file/bot${env.BOT_TOKEN}/${path}`);
  return res.ok ? res : null;
}
