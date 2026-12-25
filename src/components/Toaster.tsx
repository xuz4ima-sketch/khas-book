"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { ToastDetail } from "@/lib/toast";

export default function Toaster() {
  const [t, setT] = useState<(ToastDetail & { id: number }) | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const on = (e: Event) => {
      const d = (e as CustomEvent<ToastDetail>).detail;
      setT({ ...d, id: Date.now() });
      clearTimeout(timer);
      timer = setTimeout(() => setT(null), 3600);
    };
    window.addEventListener("khas:toast", on);
    return () => { window.removeEventListener("khas:toast", on); clearTimeout(timer); };
  }, []);
  if (!t) return null;
  return (
    <div className="toast" role="status" key={t.id}>
      <span>{t.msg}</span>
      {t.href && <Link href={t.href}>{t.linkText ?? "Открыть"}</Link>}
    </div>
  );
}
