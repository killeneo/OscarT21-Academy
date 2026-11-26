import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OrganizationProfilePage } from "@/components/organization-pages";
import { getMessages, hasLocale } from "@/lib/i18n";

// Signed-in users only, like specialist profiles: no indexing, no names in the title before the session check.
export async function generateMetadata({ params }: PageProps<"/[lang]/organizations/[id]">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const m = getMessages(lang);
  return { title: `${m.organizations.catalogTitle} — ${m.common.brand}`, robots: { index: false, follow: false } };
}

/** Runtime id segment: the page may block; the session check and lookup run in its Suspense part. */
export const instant = false;

export default async function Page({ params }: PageProps<"/[lang]/organizations/[id]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  return <OrganizationProfilePage lang={lang} id={params.then((p) => p.id)} />;
}
