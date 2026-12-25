import type { Metadata } from "next";
import { notFound } from "next/navigation";
import AudioPlayer from "@/components/AudioPlayer";
import { library, getLibraryItem } from "@/lib/data";

export const dynamicParams = false;
export const generateStaticParams = () => library.filter((l) => l.type === "audio").map((l) => ({ slug: l.slug }));

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const item = getLibraryItem((await params).slug);
  if (!item) return {};
  return {
    title: `${item.title} — слушать аудиокнигу бесплатно`,
    description: `Аудиокнига «${item.title}», ${item.author}. Слушать онлайн бесплатно, по главам, без регистрации.`,
    alternates: { canonical: `/library/listen/${item.slug}/` },
  };
}

export default async function ListenPage({ params }: Params) {
  const item = getLibraryItem((await params).slug);
  if (!item || item.type !== "audio" || !item.chapters?.length) notFound();
  return <AudioPlayer item={item} />;
}
