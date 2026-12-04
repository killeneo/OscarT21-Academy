// Unit tests for the word-based search helpers. Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { everyWordMatches, relevance } from "../lib/search/sql.ts";
import { MAX_TOKENS, queryTokens, toCyrillic, toLatin, wordVariants } from "../lib/search/text.ts";

test("a query is split into words, limited in count and length", () => {
  assert.deepEqual(queryTokens("  логопед   Алия "), ["логопед", "Алия"]);
  assert.deepEqual(queryTokens(""), []);
  assert.equal(queryTokens("a b c d e f g h").length, MAX_TOKENS);
  assert.equal(queryTokens("x".repeat(500))[0].length, 40);
});

test("Latin words are also tried in Cyrillic and the other way round", () => {
  assert.equal(toCyrillic("Aliya"), "алия");
  assert.equal(toCyrillic("Dilnoza"), "дилноза");
  assert.equal(toCyrillic("Shaxzoda"), "шахзода");
  assert.equal(toCyrillic("Bo'ston"), "бўстон");
  assert.equal(toCyrillic("Bo’ston"), "бўстон", "typographic apostrophes count");
  assert.equal(toLatin("Алия"), "aliya");
  assert.equal(toLatin("Жасур"), "zhasur");
  assert.deepEqual(wordVariants("Aliya"), ["Aliya", "алия"]);
  assert.deepEqual(wordVariants("Алия"), ["Алия", "aliya"]);
  assert.deepEqual(wordVariants("123"), ["123"], "digits stay as they are");
  assert.deepEqual(wordVariants("aлия"), ["aлия"], "mixed scripts are not transliterated");
});

test("every word must match; patterns are bound as parameters, wildcards are escaped", () => {
  const args = [];
  const sql = everyWordMatches("логопед 50%", ["a ILIKE ANY(?)", "b ILIKE ANY(?)"], args);
  assert.equal(sql, "(a ILIKE ANY($1::text[]) OR b ILIKE ANY($1::text[])) AND (a ILIKE ANY($2::text[]) OR b ILIKE ANY($2::text[]))");
  assert.deepEqual(args[0], ["%логопед%", "%logoped%"]);
  assert.deepEqual(args[1], ["%50\\%%"]);
  assert.ok(!sql.includes("логопед") && !sql.includes("%"), "user text never reaches the SQL text");
  assert.equal(everyWordMatches("   ", ["a ILIKE ANY(?)"], []), null);
  const hostile = [];
  const text = everyWordMatches("'; DROP TABLE users;--", ["a ILIKE ANY(?)"], hostile);
  assert.ok(!text.includes("DROP"));
});

test("relevance scores a name hit above other fields", () => {
  const args = [];
  const sql = relevance("Алия", ["n ILIKE ANY(?)"], ["h ILIKE ANY(?)"], args);
  assert.equal(sql, "(CASE WHEN (n ILIKE ANY($1::text[])) THEN 2 WHEN (h ILIKE ANY($1::text[])) THEN 1 ELSE 0 END)");
  assert.equal(relevance("", ["n ILIKE ANY(?)"], ["h ILIKE ANY(?)"], []), null);
});
