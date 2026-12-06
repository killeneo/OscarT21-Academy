/**
 * Supported countries (CIS, Central Asia, Georgia and Ukraine) and their cities, as slugs. Display names live in the i18n dictionaries
 * (search.countries, search.cities). A city slug is stored as is (users.city, profiles, organizations), so slugs are
 * never renamed or reused; adding one needs no migration.
 */
export const COUNTRIES = [
  { slug: "uz", cities: ["tashkent", "samarkand", "bukhara", "andijan", "namangan", "fergana", "nukus", "navoi", "karshi", "termez", "urgench", "jizzakh"] },
  { slug: "kz", cities: ["almaty", "astana", "shymkent", "karaganda", "aktobe"] },
  { slug: "kg", cities: ["bishkek", "osh"] },
  { slug: "tj", cities: ["dushanbe", "khujand"] },
  { slug: "tm", cities: ["ashgabat", "turkmenabat"] },
  { slug: "ru", cities: ["moscow", "saint_petersburg", "kazan", "novosibirsk", "yekaterinburg"] },
  { slug: "by", cities: ["minsk"] },
  { slug: "am", cities: ["yerevan"] },
  { slug: "az", cities: ["baku"] },
  { slug: "md", cities: ["chisinau"] },
  { slug: "ge", cities: ["tbilisi", "batumi", "kutaisi"] },
  { slug: "ua", cities: ["kyiv", "kharkiv", "odesa", "dnipro", "lviv"] },
] as const;

export type CountrySlug = (typeof COUNTRIES)[number]["slug"];
export const CITY_SLUGS = COUNTRIES.flatMap((c) => c.cities);
export type CitySlug = (typeof COUNTRIES)[number]["cities"][number];

export function isCity(value: unknown): value is CitySlug {
  return typeof value === "string" && (CITY_SLUGS as readonly string[]).includes(value);
}

/** The country a supported city belongs to; null for anything else. */
export function countryOf(city: string): CountrySlug | null {
  return COUNTRIES.find((c) => (c.cities as readonly string[]).includes(city))?.slug ?? null;
}
