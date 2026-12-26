-- Subscriptions move from KV to D1 (strongly consistent, no daily list limit, so the cron can look every minute),
-- and «Ищу книгу»: a person describes a book the shop does not have, the bot writes when the site shows one.
-- Apply: npx wrangler d1 migrations apply khasbook --remote

-- «Сообщить о поступлении» of one book
CREATE TABLE subs (
  slug TEXT NOT NULL,
  chat TEXT NOT NULL,
  base INTEGER NOT NULL DEFAULT 0,  -- stock when subscribed, lowered as copies sell: an arrival is stock above it
  armed INTEGER NOT NULL DEFAULT 0, -- 1: the book arrived; the message goes as soon as the site shows it in stock
  created INTEGER NOT NULL,
  PRIMARY KEY (slug, chat)
);
CREATE INDEX subs_chat ON subs (chat);
CREATE INDEX subs_armed ON subs (armed, slug);

-- «Ищу книгу»: free text (title, author); chat is NULL until the person opens the bot from the site
CREATE TABLE wants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat TEXT,
  token TEXT UNIQUE,                -- the site's one-time link /start w_<token>, NULL once linked
  query TEXT NOT NULL,
  created INTEGER NOT NULL
);
CREATE INDEX wants_chat ON wants (chat);

-- a book is sent to a want only once
CREATE TABLE want_hits (
  want INTEGER NOT NULL,
  slug TEXT NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY (want, slug)
);
