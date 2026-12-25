"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { openCard, plainClick } from "@/lib/nav";

/** The card's link: the book page opens out of the centre of the screen instead of a hard cut. */
export default function CardLink({ href, className, children, label }: { href: string; className?: string; children: React.ReactNode; label?: string }) {
  const router = useRouter();
  return (
    <Link
      href={href} className={className} aria-label={label}
      onClick={(e) => {
        if (!plainClick(e)) return;
        e.preventDefault();
        router.prefetch(href);
        openCard(href, (h) => router.push(h));
      }}
    >
      {children}
    </Link>
  );
}
