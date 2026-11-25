import { notFound, redirect } from "next/navigation";
import { hasLocale } from "@/lib/i18n";

/** The administration starts with the user list; the role is checked there. */
export default async function Page({ params }: PageProps<"/[lang]/admin">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  redirect(`/${lang}/admin/users`);
}
