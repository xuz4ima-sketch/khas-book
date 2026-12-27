import type { Metadata } from "next";
import AdminApp from "@/components/admin/AdminApp";
import { settings } from "@/lib/data";
import "./admin.css";

export const metadata: Metadata = {
  title: "Админка",
  robots: { index: false, follow: false },
  // no shop manifest here: added to the home screen, this page must open as the admin panel
  manifest: null,
  appleWebApp: { title: "Админка" },
};

/** The owner's panel. A static page: everything it reads and saves goes through the bot Worker (settings.botApi). */
export default function AdminPage() {
  return <AdminApp botApi={settings.botApi} botName={settings.telegramBot} base={process.env.NEXT_PUBLIC_BASE_PATH || ""} />;
}
