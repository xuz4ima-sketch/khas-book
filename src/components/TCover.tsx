import type { LibraryItem } from "@/lib/data";

/** Typographic cover for free library items (no artwork needed). */
export default function TCover({ item }: { item: Pick<LibraryItem, "title" | "author" | "tone"> }) {
  return (
    <div className={`tcover tone-${item.tone}`} role="img" aria-label={`Обложка: ${item.title}`}>
      <div>
        <div className="tcover-title">{item.title}</div>
        <div className="tcover-rule" />
        <div className="tcover-author">{item.author}</div>
      </div>
      <div className="tcover-mark">KHAS BOOK</div>
    </div>
  );
}
