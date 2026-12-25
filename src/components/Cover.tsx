import { coverSet, coverSm } from "@/lib/asset";

export default function Cover({ slug, title, out = false, priority = false, sizes = "(min-width: 900px) 180px, 42vw" }: {
  slug: string; title: string; out?: boolean; priority?: boolean; sizes?: string;
}) {
  return (
    <div className={out ? "cover cover-out" : "cover"}>
      <img
        src={coverSm(slug)}
        srcSet={coverSet(slug)}
        alt={`Обложка книги «${title}»`}
        width={600}
        height={850}
        sizes={sizes}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : "auto"}
        decoding="async"
      />
    </div>
  );
}
