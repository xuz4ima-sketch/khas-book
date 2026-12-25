"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { openCard, plainClick } from "@/lib/nav";

/** The card's link: the card grows into the book page instead of a hard cut. */
export default function CardLink({ href, className, children }: { href: string; className?: string; children: React.ReactNode }) {
  const router = useRouter();
  return (
    <Link
      href={href} className={className}
      onClick={(e) => {
        if (!plainClick(e)) return;
        const card = (e.currentTarget as HTMLElement).closest<HTMLElement>(".card-book");
        if (!card || document.querySelector(".veil")) return;
        e.preventDefault();
        router.prefetch(href);
        openCard(card, href, (h) => router.push(h));
      }}
    >
      {children}
    </Link>
  );
}
