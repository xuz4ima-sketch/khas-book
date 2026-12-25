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
