"use client";
import { useEffect } from "react";
import { asset } from "@/lib/asset";

/** Registers public/sw.js once the page has loaded (production only: it would get in the way of dev reloads). */
export default function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    const go = () => navigator.serviceWorker.register(asset("sw.js"), { scope: asset("") }).catch(() => {});
    if (document.readyState === "complete") go();
    else addEventListener("load", go, { once: true });
  }, []);
  return null;
}
