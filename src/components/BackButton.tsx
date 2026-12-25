"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeftIcon } from "./Icons";
import { cameFromSite, plainClick } from "@/lib/nav";
import { haptic } from "@/lib/haptic";

/** "Назад": steps back inside the site; opened from outside, it leads to the given section. */
export default function BackButton({ fallback, label = "Назад", className = "" }: { fallback: string; label?: string; className?: string }) {
  const router = useRouter();
  return (
    <Link
      href={fallback} className={`back-btn ${className}`}
      onClick={(e) => {
        haptic();
        if (!plainClick(e) || !cameFromSite()) return;
        e.preventDefault();
        router.back();
      }}
    >
      <ArrowLeftIcon />{label}
    </Link>
  );
}
