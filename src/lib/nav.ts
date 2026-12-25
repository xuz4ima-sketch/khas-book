/* In-app navigation helpers: an honest "back" and the layer that grows out of a block. */

let moves = 0;
/** Header calls this on every route change: after the first one, "back" stays inside the site. */
export const noteRoute = () => { moves++; };
export const cameFromSite = () => moves > 1;

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export const plainClick = (e: React.MouseEvent) => !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0);

/** clip-path inset that cuts the full screen down to a rectangle */
const clipOf = (r: DOMRect, radius: number) =>
  `inset(${r.top}px ${innerWidth - r.right}px ${innerHeight - r.bottom}px ${r.left}px round ${radius}px)`;

/** Grows a full-screen layer out of a block (or shrinks it back into it). */
export function growFrom(layer: HTMLElement, from: DOMRect, back = false) {
  const small = clipOf(from, 18);
  const full = "inset(0px 0px 0px 0px round 0px)";
  if (reduced()) return layer.animate({ opacity: back ? [1, 0] : [0, 1] }, { duration: 160, fill: "forwards" });
  return layer.animate({ clipPath: back ? [full, small] : [small, full] }, { duration: back ? 380 : 520, easing: "cubic-bezier(0.32, 0.72, 0, 1)", fill: "forwards" });
}
