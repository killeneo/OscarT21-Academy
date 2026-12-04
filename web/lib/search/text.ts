// Pure helpers of the text search (no imports, unit-tested with node --test).
//
// A query is split into words; every word must be found (in any searched field), so "логопед Алия" finds the speech
// therapist named Алия. Names are stored in whatever script the specialist used, while people type in Russian
// Cyrillic, Uzbek Latin or Uzbek Cyrillic, so each word is also tried in the other script.

export const MAX_TOKENS = 5;
const MAX_TOKEN_LENGTH = 40;

/** The words of a query: at most MAX_TOKENS, each trimmed to MAX_TOKEN_LENGTH characters. */
export function queryTokens(q: string): string[] {
  return q
    .normalize("NFC")
    .split(/\s+/)
    .map((t) => [...t].slice(0, MAX_TOKEN_LENGTH).join(""))
    .filter((t) => t.length > 0)
    .slice(0, MAX_TOKENS);
}

const APOSTROPHES = /[ʻʼ’‘`´]/g;

// Latin digraphs first, then single letters (Uzbek Latin and the usual transliteration of Russian names).
const LATIN_TO_CYRILLIC: [string, string][] = [
  ["o'", "ў"], ["g'", "ғ"], ["sh", "ш"], ["ch", "ч"], ["yo", "ё"], ["yu", "ю"], ["ya", "я"], ["ye", "е"], ["ts", "ц"],
  ["zh", "ж"], ["kh", "х"],
  ["a", "а"], ["b", "б"], ["d", "д"], ["e", "е"], ["f", "ф"], ["g", "г"], ["h", "ҳ"], ["i", "и"], ["j", "ж"], ["k", "к"],
  ["l", "л"], ["m", "м"], ["n", "н"], ["o", "о"], ["p", "п"], ["q", "қ"], ["r", "р"], ["s", "с"], ["t", "т"], ["u", "у"],
  ["v", "в"], ["x", "х"], ["y", "й"], ["z", "з"],
];

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "sch",
  ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya", ў: "o'", ғ: "g'", қ: "q", ҳ: "h",
};

const HAS_LATIN = /[a-z]/i;
const HAS_CYRILLIC = /[Ѐ-ӿ]/;

/** Latin letters to Cyrillic (lower case). Characters that are not Latin letters are kept. */
export function toCyrillic(word: string): string {
  const s = word.toLowerCase().replace(APOSTROPHES, "'");
  let out = "";
  for (let i = 0; i < s.length; ) {
    const rule = LATIN_TO_CYRILLIC.find(([from]) => s.startsWith(from, i));
    if (rule) {
      out += rule[1];
      i += rule[0].length;
    } else {
      out += s[i];
      i += 1;
    }
  }
  return out;
}

/** Cyrillic letters to Latin (lower case). Characters that are not Cyrillic letters are kept. */
export function toLatin(word: string): string {
  return [...word.toLowerCase()].map((ch) => CYRILLIC_TO_LATIN[ch] ?? ch).join("");
}

/** The word itself plus its spelling in the other script (when it has letters of one script only). */
export function wordVariants(word: string): string[] {
  const out = new Set<string>([word]);
  if (HAS_LATIN.test(word) && !HAS_CYRILLIC.test(word)) out.add(toCyrillic(word));
  else if (HAS_CYRILLIC.test(word) && !HAS_LATIN.test(word)) out.add(toLatin(word));
  return [...out].filter((v) => v.length > 0);
}
