// App icons (home screen) cut from the site's own logo: the calligraphy with the books, white on the brand
// blue. Run by hand after the logo changes: node scripts/make-icons.mjs. The results are committed.
import { mkdirSync } from "node:fs";
import sharp from "sharp";

const BLUE = "#203d4d";
const W = 625, H = 346; // the calligraphic part of hero-logo.webp; the letters "KHA" stand above its long tail
const letters = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="376" height="245"/></svg>`);
const cut = await sharp("public/hero-logo.webp").extract({ left: 0, top: 0, width: W, height: H })
  .composite([{ input: letters, blend: "dest-out" }]).png().toBuffer();
const mark = await sharp(cut).trim().png().toBuffer();

async function icon(size, share, file) {
  const input = await sharp(mark).resize({ width: Math.round(size * share) }).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 3, background: BLUE } })
    .composite([{ input, gravity: "centre" }]).png({ compressionLevel: 9 }).toFile(file);
}

mkdirSync("public/icons", { recursive: true });
await icon(192, 0.9, "public/icons/icon-192.png");
await icon(512, 0.9, "public/icons/icon-512.png");
await icon(512, 0.74, "public/icons/maskable-512.png"); // Android cuts it to a circle: stay inside the middle 80%
await icon(180, 0.9, "src/app/apple-icon.png");
