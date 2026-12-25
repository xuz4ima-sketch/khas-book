/* In-app navigation helpers: an honest "back" and the card that opens into its page. */

let moves = 0;
/** Header calls this on every route change: after the first one, "back" stays inside the site. */
export const noteRoute = () => { moves++; };
export const cameFromSite = () => moves > 1;

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export const plainClick = (e: React.MouseEvent) => !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0);

/** clip-path inset that cuts the full screen down to a rectangle */
const clipOf = (r: DOMRect, radius: number) =>
  `inset(${r.top}px ${innerWidth - r.right}px ${innerHeight - r.bottom}px ${r.left}px round ${radius}px)`;

/**
 * A book card opens into its page: a panel grows from the card to the whole screen, the cover
 * rides along, the route changes under the panel, the cover settles where the page shows it,
 * then the panel melts away. Falls back to plain navigation when motion is reduced.
 */
export async function openCard(card: HTMLElement, href: string, push: (href: string) => void) {
  if (reduced() || !("animate" in card)) { push(href); return; }
  const rect = card.getBoundingClientRect();
  const img = card.querySelector<HTMLImageElement>(".cover img");
  const veil = document.createElement("div");
  veil.className = "veil";
  veil.style.clipPath = clipOf(rect, 10);
  document.body.appendChild(veil);

  let ghost: HTMLImageElement | null = null;
  let from: DOMRect | null = null;
  if (img) {
    from = img.getBoundingClientRect();
    ghost = img.cloneNode() as HTMLImageElement;
    ghost.className = "veil-cover";
    Object.assign(ghost.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
    document.body.appendChild(ghost);
  }

  const ease = "cubic-bezier(0.32, 0.72, 0, 1)";
  const target = new URL(href, location.href).pathname;
  const grow = veil.animate(
    [{ clipPath: clipOf(rect, 10), backgroundColor: "#203d4d" }, { clipPath: "inset(0px 0px 0px 0px round 0px)", backgroundColor: "#ffffff" }],
    { duration: 460, easing: ease, fill: "forwards" },
  );
  // the page changes only once the panel covers the screen, so nothing jumps behind it
  await grow.finished.catch(() => {});
  push(href);

  // wait until the new page is in place (or give up quietly)
  const find = () => (location.pathname.endsWith(target) ? document.querySelector<HTMLElement>(".book-stage .cover, .book-stage .photo") : null);
  const t0 = performance.now();
  let dest = find();
  while (!dest && performance.now() - t0 < 3000) { await new Promise((r) => setTimeout(r, 30)); dest = find(); }
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  if (ghost && from && dest) {
    const to = dest.getBoundingClientRect();
    if (to.width > 0 && to.bottom > 0 && to.top < innerHeight) {
      await ghost.animate(
        [
          { transform: "none" },
          { transform: `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width}, ${to.height / from.height})` },
        ],
        { duration: 420, easing: ease, fill: "forwards" },
      ).finished.catch(() => {});
    }
  }
  const out = { opacity: [1, 0] } as PropertyIndexedKeyframes;
  ghost?.animate(out, { duration: 220, fill: "forwards" });
  await veil.animate(out, { duration: 280, easing: "ease-out", fill: "forwards" }).finished.catch(() => {});
  veil.remove();
  ghost?.remove();
}

/** Grows a full-screen layer out of a block (or shrinks it back into it). */
export function growFrom(layer: HTMLElement, from: DOMRect, back = false) {
  const small = clipOf(from, 18);
  const full = "inset(0px 0px 0px 0px round 0px)";
  if (reduced()) return layer.animate({ opacity: back ? [1, 0] : [0, 1] }, { duration: 160, fill: "forwards" });
  return layer.animate({ clipPath: back ? [full, small] : [small, full] }, { duration: back ? 380 : 520, easing: "cubic-bezier(0.32, 0.72, 0, 1)", fill: "forwards" });
}
