/** What the bot waits for from a person: the owner's price or track number, a customer's «Ищу книгу» text. */

const STATE_TTL = 15 * 60_000;

export async function setState(env, chat, kind, data) {
  await env.DB.prepare("INSERT INTO states (chat, kind, data, expires) VALUES (?, ?, ?, ?) ON CONFLICT(chat) DO UPDATE SET kind = excluded.kind, data = excluded.data, expires = excluded.expires")
    .bind(chat, kind, data, Date.now() + STATE_TTL).run();
}

export async function takeState(env, chat) {
  const row = await env.DB.prepare("DELETE FROM states WHERE chat = ? RETURNING *").bind(chat).first();
  return row && row.expires > Date.now() ? row : null;
}
