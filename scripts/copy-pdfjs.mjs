// Copies the pdf.js worker, CMaps, standard fonts and wasm decoders into public/pdfjs,
// so the reader loads them from our own origin (no CDN, fits the CSP). Runs before dev and build.
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const src = dirname(require.resolve("pdfjs-dist/package.json"));
const dst = join(process.cwd(), "public", "pdfjs");
rmSync(dst, { recursive: true, force: true });
mkdirSync(dst, { recursive: true });
cpSync(join(src, "legacy/build/pdf.worker.min.mjs"), join(dst, "pdf.worker.min.mjs"));
for (const dir of ["cmaps", "standard_fonts", "wasm"]) cpSync(join(src, dir), join(dst, dir), { recursive: true });
console.log("pdf.js assets ->", dst);
