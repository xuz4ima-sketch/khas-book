-- KHAS BOOK bot: orders, admin sessions, drafts, newsletter, outgoing message queue.
-- Apply: npx wrangler d1 migrations apply khasbook --remote

CREATE TABLE orders (
  number TEXT PRIMARY KEY,          -- KB-1226-7QX4
  token TEXT NOT NULL,              -- lets the customer attach their Telegram to the order
  status TEXT NOT NULL,             -- new | confirmed | shipped | cancelled
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  items TEXT NOT NULL,              -- JSON [{ slug, title, author, price, qty }], prices at order time
  sum INTEGER NOT NULL,
  count INTEGER NOT NULL,
  unpriced INTEGER NOT NULL DEFAULT 0,
  client_sum INTEGER,               -- the sum the browser showed (differs when prices changed)
  delivery TEXT NOT NULL,
  delivery_label TEXT NOT NULL,
  name TEXT,
  phone TEXT,
  address TEXT,
  comment TEXT,
  customer_chat TEXT,
  track TEXT,
  stock_taken INTEGER NOT NULL DEFAULT 0,  -- 1 once confirming took the copies off stock
  owner_msg INTEGER,                       -- the owner's order card in Telegram, edited on every change
  anonymized INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX orders_status ON orders (status, created);
CREATE INDEX orders_created ON orders (created);

-- admin login: a one-time link from the bot (kind 'login', 10 minutes) becomes a session (30 days)
CREATE TABLE sessions (
  hash TEXT PRIMARY KEY,            -- sha256 of the token: a leaked table does not log anyone in
  kind TEXT NOT NULL,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL
);

-- what the bot waits for from the owner: a price, a track number
CREATE TABLE states (
  chat TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  expires INTEGER NOT NULL
);

-- a new book sent to the bot as a photo with a caption, finished in the admin panel
CREATE TABLE drafts (
  id TEXT PRIMARY KEY,
  created INTEGER NOT NULL,
  file_id TEXT NOT NULL,
  data TEXT NOT NULL,               -- JSON { title, author, price, stock }
  status TEXT NOT NULL              -- open | done
);

-- stock and price edits made in the bot, saved together in one commit
CREATE TABLE edits (
  slug TEXT PRIMARY KEY,
  stock_delta INTEGER NOT NULL DEFAULT 0,
  price INTEGER,
  updated INTEGER NOT NULL
);

-- newsletter: new books and books back in stock; genres '*' = all, else a JSON array of slugs
CREATE TABLE news (
  chat TEXT PRIMARY KEY,
  genres TEXT NOT NULL,
  created INTEGER NOT NULL
);

-- offers to post a new / returned book to the channel and the newsletter
CREATE TABLE posts (
  slug TEXT NOT NULL,
  kind TEXT NOT NULL,               -- new | back
  created INTEGER NOT NULL,
  status TEXT NOT NULL,             -- offered | done | skipped
  PRIMARY KEY (slug, created)
);

-- outgoing Telegram messages, sent by the cron in small portions (the free plan allows 50 requests per run)
CREATE TABLE outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  method TEXT NOT NULL,
  body TEXT NOT NULL,
  kind TEXT NOT NULL,               -- arrival | news | owner | customer | channel
  ref TEXT NOT NULL DEFAULT '',     -- arrival: slug; news: chat
  tries INTEGER NOT NULL DEFAULT 0,
  not_before INTEGER NOT NULL DEFAULT 0
);

-- simple counters for rate limits (orders per IP)
CREATE TABLE rate (
  key TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  reset INTEGER NOT NULL
);
