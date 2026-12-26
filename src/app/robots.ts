import type { MetadataRoute } from "next";
import { settings } from "@/lib/data";

export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
  return {
    rules: { userAgent: "*", allow: "/", disallow: [`${base}/cart/`, `${base}/order/`, `${base}/favorites/`, `${base}/admin/`] },
    sitemap: `${settings.siteUrl}${base}/sitemap.xml`,
  };
}
