import { notFound, redirect } from "next/navigation";
import { hasLocale } from "@/lib/i18n";

// The weekly schedule now lives in the Cabinet; old links and bookmarks land there.
export default async function Page({ params }: PageProps<"/[lang]/schedule">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  redirect(`/${lang}/account`);
}
