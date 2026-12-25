import Link from "next/link";

/** Temporary text logo. Replace the contents of this component with an <img>/<svg> when the real logo is ready. */
export default function Logo({ tagline }: { tagline?: string }) {
  return (
    <Link href="/" className="logo" aria-label="KHAS BOOK — на главную">
      KHAS BOOK
      {tagline && <small aria-hidden="true">{tagline}</small>}
    </Link>
  );
}
