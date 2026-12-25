"use client";
import Link from "next/link";

/** The card's link: the book page grows out of the centre of the screen instead of a hard cut
 *  (the "card" transition type, see PageTransition and globals.css). */
export default function CardLink({ href, className, children, label }: { href: string; className?: string; children: React.ReactNode; label?: string }) {
  return (
    <Link href={href} className={className} aria-label={label} transitionTypes={["card"]}>
      {children}
    </Link>
  );
}
