/**
 * The viewer's comparison list ("compare specialists"). It lives only in this browser (localStorage), holds nothing
 * but public catalog data (profile id, display name, category label) and is never sent to the server except as the
 * ids in the comparison page's URL, where the server re-checks visibility. Safe to import from server code: nothing
 * touches `window` until a function is called in the browser.
 */

/** At most this many specialists are compared side by side (the drawer and the page both enforce it). */
export const MAX_COMPARE = 4;

export type CompareItem = { id: string; name: string; category: string };

const KEY = "compare:specialists:v1";
const EVENT = "compare:change";
const EMPTY: CompareItem[] = [];
const ID_RE = /^[0-9a-f-]{36}$/i;

let cache: { raw: string | null; items: CompareItem[] } = { raw: null, items: EMPTY };

function read(): CompareItem[] {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    return EMPTY; // storage disabled (private mode, policy)
  }
  // useSyncExternalStore needs a stable snapshot: re-parse only when the stored text changed.
  if (raw === cache.raw) return cache.items;
  let items: CompareItem[] = EMPTY;
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      items = parsed
        .filter((x): x is CompareItem => !!x && typeof x.id === "string" && ID_RE.test(x.id) && typeof x.name === "string" && typeof x.category === "string")
        .slice(0, MAX_COMPARE)
        .map((x) => ({ id: x.id, name: x.name.slice(0, 120), category: x.category.slice(0, 120) }));
    }
  } catch {
    items = EMPTY;
  }
  cache = { raw, items };
  return items;
}

function write(items: CompareItem[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(items));
  } catch {
    // Full or disabled storage: the change is lost, nothing else breaks.
  }
  window.dispatchEvent(new Event(EVENT));
}

export function subscribe(onChange: () => void) {
  // `storage` fires for changes made in other tabs, EVENT for this one.
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === KEY) onChange();
  };
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export const getSnapshot = read;
export const getServerSnapshot = () => EMPTY;

/** Adds an item; returns false when the list is already full. */
export function addItem(item: CompareItem): boolean {
  const items = read();
  if (items.some((x) => x.id === item.id)) return true;
  if (items.length >= MAX_COMPARE) return false;
  write([...items, item]);
  return true;
}

export function removeItem(id: string) {
  write(read().filter((x) => x.id !== id));
}

export function clearItems() {
  write([]);
}

/** Keeps only the given ids (after the server dropped hidden profiles), in their current order. */
export function retainItems(ids: string[]) {
  const keep = new Set(ids.map((x) => x.toLowerCase()));
  const items = read();
  const next = items.filter((x) => keep.has(x.id.toLowerCase()));
  if (next.length !== items.length) write(next);
}

export function compareHref(lang: string, ids: string[]) {
  return `/${lang}/specialists/compare${ids.length ? `?${new URLSearchParams({ ids: ids.join(",") })}` : ""}`;
}
