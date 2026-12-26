/**
 * Outgoing message queue. A run of the Worker on the free plan may make only 50 requests, so a broadcast
 * (an arrival for 300 subscribers, a newsletter) is queued here and the cron sends it in portions.
 * Rows are claimed by deleting them (DELETE … RETURNING), so two runs never send the same message twice.
 */
import { tg } from "./telegram.js";
import { forgetUser } from "./subs.js";

export const PORTION = 30;

/** Queue messages: [{ method, body, kind, ref }] in one D1 batch. */
export async function enqueue(env, items) {
  if (!items.length) return;
  const st = env.DB.prepare("INSERT INTO outbox (method, body, kind, ref) VALUES (?, ?, ?, ?)");
  for (let i = 0; i < items.length; i += 50) {
    await env.DB.batch(items.slice(i, i + 50).map((m) => st.bind(m.method || "sendMessage", JSON.stringify(m.body), m.kind, m.ref ?? "")));
  }
}

export const message = (chat, text, extra = {}) => ({
  chat_id: chat, text, parse_mode: "HTML", link_preview_options: { is_disabled: true }, ...extra,
});

/** Send up to `limit` queued messages. Returns { sent, failed, left }. */
export async function drain(env, limit = PORTION) {
  const t = Date.now();
  const { results = [] } = await env.DB.prepare(
    "DELETE FROM outbox WHERE id IN (SELECT id FROM outbox WHERE not_before <= ? ORDER BY id LIMIT ?) RETURNING *",
  ).bind(t, limit).all();
  results.sort((a, b) => a.id - b.id);

  let sent = 0, failed = 0;
  const back = [];   // to retry later
  let pause = 0;     // Telegram asked to slow down: the rest waits
  for (const row of results) {
    if (pause) { back.push({ ...row, not_before: t + pause }); continue; }
    let body;
    try { body = JSON.parse(row.body); } catch { failed++; continue; }
    const r = await tg(env, row.method, body);
    if (r.ok) { sent++; continue; }
    if (r.error_code === 429) {
      pause = Math.min(3600, Number(r.parameters?.retry_after) || 30) * 1000;
      back.push({ ...row, not_before: t + pause });
    } else if (r.error_code === 403) {
      failed++; // blocked the bot or left: stop writing to them
      const chat = String(body.chat_id ?? "");
      if (row.kind === "arrival") await forgetUser(env, chat);
      if (row.kind === "news" || row.kind === "arrival") await env.DB.prepare("DELETE FROM news WHERE chat = ?").bind(chat).run();
    } else if (r.error_code === 400) {
      failed++; // chat gone, bad message: retrying will not help
    } else if (row.tries < 5) {
      back.push({ ...row, tries: row.tries + 1, not_before: t + 60_000 * (row.tries + 1) });
    } else failed++;
  }
  if (back.length) {
    const st = env.DB.prepare("INSERT INTO outbox (id, method, body, kind, ref, tries, not_before) VALUES (?, ?, ?, ?, ?, ?, ?)");
    await env.DB.batch(back.map((r) => st.bind(r.id, r.method, r.body, r.kind, r.ref, r.tries, r.not_before)));
  }
  const left = (await env.DB.prepare("SELECT COUNT(*) AS n FROM outbox").first())?.n ?? 0;
  return { sent, failed, left };
}
