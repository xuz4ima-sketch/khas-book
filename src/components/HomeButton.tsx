import Link from "next/link";
import { HomeIcon } from "./Icons";

/** "На главную": every section opened from the menu starts with a clear way back to the first screen. */
export default function HomeButton({ dark = false }: { dark?: boolean }) {
  return (
    <div className={dark ? "home-row home-row-dark" : "home-row"}>
      <Link href="/" className="back-btn home-btn"><HomeIcon />На главную</Link>
    </div>
  );
}
