import { COUNTRIES } from "@/lib/geo";

/**
 * The supported cities as <option>s grouped by country (<optgroup>), for every city <select>: names in the UI
 * language, the stored value is the city slug.
 */
export function CityOptions({ cities, countries }: { cities: Record<string, string>; countries: Record<string, string> }) {
  return (
    <>
      {COUNTRIES.map((c) => (
        <optgroup key={c.slug} label={countries[c.slug] ?? c.slug}>
          {c.cities.map((slug) => (
            <option key={slug} value={slug}>
              {cities[slug] ?? slug}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}
