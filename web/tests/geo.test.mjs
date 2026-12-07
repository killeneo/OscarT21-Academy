// Unit tests for the supported countries and cities (CIS, Central Asia, Georgia and Ukraine).
// Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { CITY_SLUGS, COUNTRIES, countryOf, isCity } from "../lib/geo.ts";
import { en } from "../lib/i18n/en.ts";
import { kaa } from "../lib/i18n/kaa.ts";
import { kk } from "../lib/i18n/kk.ts";
import { ky } from "../lib/i18n/ky.ts";
import { ru } from "../lib/i18n/ru.ts";
import { uzCyrl } from "../lib/i18n/uz-cyrl.ts";
import { uz } from "../lib/i18n/uz.ts";

test("city slugs are unique, fit the database check and belong to one country", () => {
  assert.equal(new Set(CITY_SLUGS).size, CITY_SLUGS.length);
  for (const c of CITY_SLUGS) assert.match(c, /^[a-z_]{1,30}$/, c);
  assert.equal(countryOf("tashkent"), "uz");
  assert.equal(countryOf("almaty"), "kz");
  assert.equal(countryOf("tbilisi"), "ge");
  assert.equal(countryOf("kyiv"), "ua");
  assert.equal(countryOf("atlantis"), null);
  assert.ok(isCity("bishkek") && !isCity("Bishkek") && !isCity("uz") && !isCity(null));
});

test("every country and city has a name in every interface language", () => {
  for (const [loc, m] of Object.entries({ ru, en, uz, uzCyrl, kaa, ky, kk })) {
    for (const c of COUNTRIES) {
      assert.ok(m.search.countries[c.slug], `${loc}: country ${c.slug}`);
      for (const city of c.cities) assert.ok(m.search.cities[city], `${loc}: city ${city}`);
    }
    assert.deepEqual(Object.keys(m.search.cities).sort(), [...CITY_SLUGS].sort(), `${loc}: no names for unknown cities`);
  }
});
