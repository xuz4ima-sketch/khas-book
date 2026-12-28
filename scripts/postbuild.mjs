// Post-processing of the static export (out/). Runs after `next build`.
//  1. Windows fix: Next writes prefetch segment files as `__next.catalog\__PAGE__.txt` (a folder),
//     because path.relative() returns backslashes there; the router asks for `__next.catalog.__PAGE__.txt`.
//     Linux builds (GitHub Actions) are already correct, so this does nothing there.
//  2. Content-Security-Policy as a <meta> tag: GitHub Pages cannot send headers. Every inline script
//     Next emitted is allowed by its sha256 hash, so a script injected into the page would not run.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync, statSync, renameSync, rmSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";

const OUT = join(process.cwd(), "out");

function walk(dir, fn) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, fn);
    fn(p, name);
  }
}

/* 1 ── flatten __next.<route>/<segment>.txt into __next.<route>.<segment>.txt */
let flattened = 0;
const segDirs = [];
walk(OUT, (p, name) => { if (name.startsWith("__next.") && statSync(p).isDirectory()) segDirs.push(p); });
for (const dir of segDirs.sort((a, b) => b.length - a.length)) {
  const parent = dirname(dir);
  walk(dir, (file) => {
    if (statSync(file).isDirectory()) return;
    const rel = file.slice(dir.length + 1).replace(/[\\/]/g, ".");
    const dest = join(parent, `${dir.slice(parent.length + 1)}.${rel}`);
    mkdirSync(dirname(dest), { recursive: true });
    renameSync(file, dest);
    flattened++;
  });
  rmSync(dir, { recursive: true, force: true });
}

/* 2 ── CSP meta with script hashes */
// the bot Worker (orders, the admin panel), the invisible captcha and Metrika, only when they are set up:
// every allowed host is a place a script could come from, so none is allowed «just in case»
const settings = JSON.parse(readFileSync(join(process.cwd(), "content", "settings.json"), "utf8"));
const METRIKA = /^\d{5,12}$/.test(String(settings.metrikaId ?? "")) ? "https://mc.yandex.ru" : "";
const YASTATIC = METRIKA ? "https://yastatic.net" : "";
let BOT = "";
try { if (settings.botApi) BOT = new URL(settings.botApi).origin; } catch { console.warn("postbuild: settings.botApi is not a URL"); }
const CAPTCHA = settings.turnstileSiteKey ? "https://challenges.cloudflare.com" : "";
const policy = (hashes) => [
  "default-src 'self'",
  `script-src 'self' ${[...hashes, "'wasm-unsafe-eval'", METRIKA, YASTATIC, CAPTCHA].filter(Boolean).join(" ")}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${METRIKA}`.trim(),
  "font-src 'self' data:",
  `connect-src 'self' ${[METRIKA, BOT].filter(Boolean).join(" ")}`.trim(),
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  CAPTCHA ? `frame-src ${CAPTCHA}` : "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

let pages = 0;
walk(OUT, (p) => {
  if (!p.endsWith(".html")) return;
  let html = readFileSync(p, "utf8");
  if (html.includes('http-equiv="Content-Security-Policy"')) return;
  const hashes = new Set();
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    const attrs = m[1], body = m[2];
    if (/\bsrc=/.test(attrs) || !body) continue;
    if (/type="application\/(ld\+)?json"/.test(attrs)) continue; // data blocks never execute
    hashes.add(`'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
  }
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy([...hashes])}"/><meta name="referrer" content="strict-origin-when-cross-origin"/>`;
  // must come before the first script, so put it right after <meta charSet>
  html = html.replace(/(<meta charSet="utf-8"\/>)/i, `$1${meta}`);
  writeFileSync(p, html);
  pages++;
});

console.log(`postbuild: CSP on ${pages} pages, ${flattened} prefetch files renamed`);
