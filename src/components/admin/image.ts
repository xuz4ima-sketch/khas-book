"use client";
/**
 * Pictures for the admin panel, all in the browser: a phone photo of a book becomes a straight 600×850 cover
 * (the four corners the owner drags are mapped onto a rectangle with a homography), plus the 360px copy
 * and a JPEG for Telegram. Safari cannot write WebP from a canvas: then only the JPEG is uploaded and the
 * site build makes the WebP from it (scripts/make-thumbs.mjs).
 */
export type Pt = { x: number; y: number };
export const COVER = { w: 600, h: 850 } as const;

export async function loadBitmap(file: Blob) {
  return createImageBitmap(file, { imageOrientation: "from-image" });
}

/** Rotates a picture by 90° clockwise. */
export async function rotate(bmp: ImageBitmap) {
  const c = new OffscreenCanvas(bmp.height, bmp.width);
  const g = c.getContext("2d")!;
  g.translate(bmp.height, 0);
  g.rotate(Math.PI / 2);
  g.drawImage(bmp, 0, 0);
  return createImageBitmap(c);
}

/** The 3×3 matrix taking each `from` point to the matching `to` point (4 pairs, solved directly). */
function homography(from: Pt[], to: Pt[]) {
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i], { x: u, y: v } = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  // Gaussian elimination with partial pivoting on the 8×9 augmented matrix
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    const d = A[c][c] || 1e-12;
    for (let k = c; k < 9; k++) A[c][k] /= d;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c];
      if (f) for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
    }
  }
  const h = A.map((row) => row[8]);
  return [...h, 1];
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Straightens the quad (top-left, top-right, bottom-right, bottom-left, in picture pixels) into a W×H canvas.
 * The source is first scaled so the book is about twice the target size: the browser's own downscale is
 * smoother than sampling a 12-megapixel photo directly.
 */
export function warp(bmp: ImageBitmap, quad: Pt[], W: number = COVER.w, H: number = COVER.h) {
  const tall = (dist(quad[0], quad[3]) + dist(quad[1], quad[2])) / 2;
  const s = Math.min(1, (2 * H) / Math.max(1, tall), 4096 / Math.max(bmp.width, bmp.height));
  const sw = Math.max(1, Math.round(bmp.width * s)), sh = Math.max(1, Math.round(bmp.height * s));
  const work = new OffscreenCanvas(sw, sh);
  const wg = work.getContext("2d", { willReadFrequently: true })!;
  wg.imageSmoothingQuality = "high";
  wg.drawImage(bmp, 0, 0, sw, sh);
  const src = wg.getImageData(0, 0, sw, sh).data;
  const q = quad.map((p) => ({ x: p.x * s, y: p.y * s }));
  const m = homography([{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }], q);

  const out = document.createElement("canvas");
  out.width = W; out.height = H;
  const og = out.getContext("2d")!;
  const img = og.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const X = x + 0.5, Y = y + 0.5;
      const w = m[6] * X + m[7] * Y + m[8];
      const u = (m[0] * X + m[1] * Y + m[2]) / w - 0.5;
      const v = (m[3] * X + m[4] * Y + m[5]) / w - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(u))), y0 = Math.max(0, Math.min(sh - 1, Math.floor(v)));
      const x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
      const fx = Math.max(0, Math.min(1, u - x0)), fy = Math.max(0, Math.min(1, v - y0));
      const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4, i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
      const o = (y * W + x) * 4;
      for (let k = 0; k < 3; k++) {
        const top = src[i00 + k] * (1 - fx) + src[i10 + k] * fx;
        const bot = src[i01 + k] * (1 - fx) + src[i11 + k] * fx;
        d[o + k] = top * (1 - fy) + bot * fy;
      }
      d[o + 3] = 255;
    }
  }
  og.putImageData(img, 0, 0);
  return out;
}

export function resized(canvas: HTMLCanvasElement | ImageBitmap, w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.drawImage(canvas, 0, 0, w, h);
  return c;
}

const toBlob = (c: HTMLCanvasElement, type: string, q: number) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Не удалось сохранить картинку"))), type, q));

let webpOk: boolean | null = null;
export function canWebp() {
  if (webpOk == null) {
    const c = document.createElement("canvas");
    c.width = c.height = 2;
    webpOk = c.toDataURL("image/webp").startsWith("data:image/webp");
  }
  return webpOk;
}

export type CoverFiles = { webp: Blob | null; sm: Blob | null; jpg: Blob; preview: string };

/** The three files of a cover from the straightened canvas. */
export async function coverFiles(c: HTMLCanvasElement): Promise<CoverFiles> {
  const jpg = await toBlob(c, "image/jpeg", 0.88);
  let webp: Blob | null = null, sm: Blob | null = null;
  if (canWebp()) {
    webp = await toBlob(c, "image/webp", 0.86);
    sm = await toBlob(resized(c, 360, 510), "image/webp", 0.8);
    if (webp.type !== "image/webp" || sm.type !== "image/webp") webp = sm = null;
  }
  return { webp, sm, jpg, preview: URL.createObjectURL(jpg) };
}

/** A photo of the copy for the gallery: the long side 1400px at most. */
export async function photoFile(file: Blob) {
  const bmp = await loadBitmap(file);
  const k = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
  const c = resized(bmp, Math.round(bmp.width * k), Math.round(bmp.height * k));
  const webp = canWebp();
  const blob = await toBlob(c, webp ? "image/webp" : "image/jpeg", 0.84);
  return { blob, ext: blob.type === "image/webp" ? "webp" : "jpg", preview: URL.createObjectURL(blob) };
}

export async function toBase64(b: Blob) {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
