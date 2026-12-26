// Makes the 360px-wide cover copies in public/covers/sm/ that cards, the showcase and search load
// (the full 600px file is only for the book page). Runs before dev and build; only missing or
// outdated copies are made, so the committed ones are left alone. Without sharp the original is copied.
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const src = join(process.cwd(), "public", "covers");
const dst = join(src, "sm");
mkdirSync(dst, { recursive: true });

let sharp = null;
try { sharp = (await import("sharp")).default; } catch { /* not installed: fall back to a plain copy */ }

// A cover added in the admin panel from Safari (it cannot write WebP) comes only as covers/tg/<slug>.jpg,
// the JPEG made for Telegram: the site's 600px WebP is made from it here.
const tg = join(src, "tg");
let fromTg = 0;
if (existsSync(tg)) {
  for (const name of readdirSync(tg)) {
    if (!/\.jpe?g$/i.test(name)) continue;
    const to = join(src, name.replace(/\.jpe?g$/i, ".webp"));
    if (existsSync(to)) continue;
    if (sharp) await sharp(join(tg, name)).resize({ width: 600, height: 850, fit: "cover" }).webp({ quality: 84, effort: 6 }).toFile(to);
    else copyFileSync(join(tg, name), to); // browsers read the image by its bytes, not by the extension
    fromTg++;
  }
}
if (fromTg) console.log(`covers: ${fromTg} made from Telegram JPEGs`);

let made = 0;
for (const name of readdirSync(src)) {
  if (!/\.(webp|jpe?g|png)$/i.test(name)) continue;
  const from = join(src, name);
  const to = join(dst, name.replace(/\.(jpe?g|png)$/i, ".webp"));
  if (existsSync(to) && statSync(to).mtimeMs >= statSync(from).mtimeMs) continue;
  if (sharp) await sharp(from).resize({ width: 360 }).webp({ quality: 78, effort: 6 }).toFile(to);
  else copyFileSync(from, to);
  made++;
}
if (made) console.log(`cover thumbs: ${made} made${sharp ? "" : " (copied: sharp is missing)"}`);
