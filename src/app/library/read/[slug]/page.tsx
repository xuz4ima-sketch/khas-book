import type { Metadata } from "next";
import { notFound } from "next/navigation";
import PdfReader from "@/components/PdfReader";
import { library, getLibraryItem } from "@/lib/data";

export const dynamicParams = false;
export const generateStaticParams = () => library.filter((l) => l.type === "pdf").map((l) => ({ slug: l.slug }));

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const item = getLibraryItem((await params).slug);
  if (!item) return {};
  return {
    title: `${item.title} — читать онлайн бесплатно`,
    description: `«${item.title}», ${item.author}. Читать бесплатно онлайн в PDF, без регистрации.`,
    alternates: { canonical: `/library/read/${item.slug}/` },
  };
}

export default async function ReadPage({ params }: Params) {
  const item = getLibraryItem((await params).slug);
  if (!item || item.type !== "pdf" || !item.file) notFound();
  return <PdfReader slug={item.slug} title={item.title} author={item.author} file={item.file} pages={item.pages ?? 0} />;
}
