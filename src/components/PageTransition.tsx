"use client";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, ViewTransition } from "react";

let lastPop = 0;

/**
 * Smooth page changes. A link or router.push() is a React transition, so the old screen fades up
 * and away while the new one rises in (browser view transitions, globals.css). A book card passes
 * the "card" type and its page grows out of the centre instead (CardLink).
 * Only the visible screen is animated (the root snapshot): capturing a whole long page as its own
 * layer costs the browser up to a second. React starts the transition because of the tiny keyed
 * marker below; the page itself takes no part in it by name (and <html> keeps its inline
 * view-transition-name, see layout.tsx, or React would drop the root animation).
 * Browser Back/Forward never get a view transition from React, and old browsers have none at all:
 * there the new page simply fades in.
 */
export default function PageTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const page = useRef<HTMLDivElement>(null);
  const first = useRef(true);

  useEffect(() => {
    const onPop = () => { lastPop = performance.now(); };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, []);

  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    const el = page.current;
    const fromHistory = performance.now() - lastPop < 1500;
    if (!el || !(fromHistory || !("startViewTransition" in document))) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.animate([{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { duration: 300, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
  }, [pathname]);

  return (
    <>
      <ViewTransition key={pathname} enter="vt-mark" exit="vt-mark" default="none">
        <span className="vt-mark" aria-hidden="true" />
      </ViewTransition>
      <div ref={page} className="route-view">{children}</div>
    </>
  );
}
