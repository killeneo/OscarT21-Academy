// Search-engine helpers shared by the landing page and its share image. Only public, non-personal facts go here.
// No imports, so the unit tests can load this file directly.

type Meta = { brand: string; title: string; description: string };

/**
 * schema.org data for the landing page: the organization (name and logo for Google's knowledge panel) and the
 * website (its name in results). No SearchAction: the catalog search needs a signed-in user.
 */
export function landingJsonLd(lang: string, htmlLang: string, m: Meta, origin: string) {
  const home = `${origin}/${lang}`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${origin}/#organization`,
        name: m.brand,
        url: `${origin}/`,
        logo: `${origin}/logo-ayra.png`,
      },
      {
        "@type": "WebSite",
        "@id": `${home}#website`,
        name: m.brand,
        url: home,
        description: m.description,
        inLanguage: htmlLang,
        publisher: { "@id": `${origin}/#organization` },
      },
    ],
  };
}

/**
 * JSON for an inline <script type="application/ld+json">. "<" is escaped so no text in the data can close the
 * script element (the data is ours, but this keeps it safe if it ever is not).
 */
export function jsonLdScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/** The descriptive part of the page title ("AYRA — <tagline>"), for the share image. */
export function titleTagline(title: string, brand: string): string {
  const prefix = `${brand} — `;
  return title.startsWith(prefix) ? title.slice(prefix.length) : title;
}
