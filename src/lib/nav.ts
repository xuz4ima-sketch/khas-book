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

type VTDocument = Document & { startViewTransition?: (update: () => Promise<void>) => { finished: Promise<void> } };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let opening = false;

/**
 * A book card opens into its page: the page, already drawn with its cover and text, grows out
 * of one point in the middle of the screen while the catalog stays where it was underneath.
 * Uses the browser's view transitions (a snapshot of the old screen and of the new one);
 * where they are missing, the new page simply grows in from the centre. Reduced motion: no animation.
 */
export function openCard(href: string, push: (href: string) => void) {
  if (opening) return;
  const doc = document as VTDocument;
  if (reduced()) { push(href); return; }
  const target = new URL(href, location.href).pathname;
  const slug = target.split("/").filter(Boolean).pop() ?? "";
  const ready = () => location.pathname.endsWith(target) && !!document.querySelector(`.book[data-slug="${CSS.escape(slug)}"]`);
  const arrive = async () => {
    push(href);
    const t0 = performance.now();
    while (!ready() && performance.now() - t0 < 2500) await wait(16);
    await wait(20); // a beat for the router to put the new page at its top
  };

  opening = true;
  const root = document.documentElement;
  if (doc.startViewTransition) {
    root.classList.add("vt-card");
    const vt = doc.startViewTransition(arrive);
    vt.finished.catch(() => {}).finally(() => { root.classList.remove("vt-card"); opening = false; });
    return;
  }
  arrive().then(() => {
    const main = document.getElementById("main");
    if (main && "animate" in main) {
      const top = main.getBoundingClientRect().top;
      main.style.transformOrigin = `50% ${innerHeight / 2 - top}px`;
      main.animate(
        [{ transform: "scale(0.06)", opacity: 0, borderRadius: "40px" }, { opacity: 1, offset: 0.35 }, { transform: "none", opacity: 1, borderRadius: "0px" }],
        { duration: 520, easing: "cubic-bezier(0.2, 0.9, 0.25, 1)" },
      ).finished.catch(() => {}).finally(() => { main.style.transformOrigin = ""; });
    }
  }).finally(() => { opening = false; });
}

/** Grows a full-screen layer out of a block (or shrinks it back into it). */
export function growFrom(layer: HTMLElement, from: DOMRect, back = false) {
  const small = clipOf(from, 18);
  const full = "inset(0px 0px 0px 0px round 0px)";
  if (reduced()) return layer.animate({ opacity: back ? [1, 0] : [0, 1] }, { duration: 160, fill: "forwards" });
  return layer.animate({ clipPath: back ? [full, small] : [small, full] }, { duration: back ? 380 : 520, easing: "cubic-bezier(0.32, 0.72, 0, 1)", fill: "forwards" });
}
