import { jsonLdScript } from "@/lib/seo";

/**
 * schema.org structured data. The only raw-HTML sink besides the locale layout's settings script (see
 * eslint.config.mjs): it takes data, never markup, and jsonLdScript escapes "<" so the script cannot be closed early.
 */
export function JsonLd({ data }: { data: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(data) }} />;
}
