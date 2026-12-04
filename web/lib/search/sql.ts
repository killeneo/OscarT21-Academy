// SQL pieces of the text search. Every value is bound as a parameter; only the caller's own column expressions (fixed
// strings in the source) reach the SQL text.
import { escapeLike } from "./params.ts";
import { queryTokens, wordVariants } from "./text.ts";

/** Condition templates: `?` stands for the array of LIKE patterns of one word, e.g. `p.display_name ILIKE ANY(?)`. */
export type Conditions = string[];

const patterns = (word: string) => wordVariants(word).map((v) => `%${escapeLike(v)}%`);

/**
 * "Every word of the query is found in at least one of the conditions", as one SQL expression, or null for an empty
 * query. Words and their other-script spellings are pushed to `args`.
 */
export function everyWordMatches(q: string, conditions: Conditions, args: unknown[]): string | null {
  const tokens = queryTokens(q);
  if (tokens.length === 0) return null;
  const perWord = tokens.map((token) => {
    args.push(patterns(token));
    const ph = `$${args.length}::text[]`;
    return `(${conditions.map((c) => c.replace("?", ph)).join(" OR ")})`;
  });
  return perWord.join(" AND ");
}

/**
 * A relevance score for ordering: each word found in one of the `strong` conditions (the name) counts 2, each word
 * found in one of the `weak` ones (headline, category) counts 1. Higher is better.
 */
export function relevance(q: string, strong: Conditions, weak: Conditions, args: unknown[]): string | null {
  const tokens = queryTokens(q);
  if (tokens.length === 0) return null;
  const terms = tokens.map((token) => {
    args.push(patterns(token));
    const ph = `$${args.length}::text[]`;
    const hit = (cs: Conditions) => `(${cs.map((c) => c.replace("?", ph)).join(" OR ")})`;
    return `(CASE WHEN ${hit(strong)} THEN 2 WHEN ${hit(weak)} THEN 1 ELSE 0 END)`;
  });
  return terms.join(" + ");
}
