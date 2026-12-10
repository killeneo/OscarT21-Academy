// Administration dashboard: query parsing and the arithmetic of profile completeness. Pure functions, no database, so
// they are unit-tested directly (tests/admin-dashboard.test.mjs).

/** Activity periods offered on the dashboard, in days. */
export const DASHBOARD_PERIODS = [7, 30, 90] as const;
export type DashboardPeriod = (typeof DASHBOARD_PERIODS)[number];
export const DEFAULT_PERIOD: DashboardPeriod = 30;

/** Days of the activity table are counted in the first market's time zone (the default of every schedule). */
export const DASHBOARD_TZ = "Asia/Tashkent";

export const ORG_PAGE_SIZE = 25;
export const ORG_STATUSES = ["draft", "pending", "approved", "rejected", "blocked"] as const;
export const ORG_TYPES = ["school", "center", "ngo", "other"] as const;
export type OrgStatus = (typeof ORG_STATUSES)[number];
export type OrgType = (typeof ORG_TYPES)[number];

/**
 * How many checks each kind of profile is scored on (the SQL in dashboard.ts adds one per filled item):
 * - specialist: name, headline, bio, education, qualification, photo, at least one service, free time, a contact,
 *   at least one qualification document;
 * - parent: questionnaire, city, gender, goals, at least one child card;
 * - organization: description, address, phone, website, public e-mail, services, programs, audiences.
 */
export const COMPLETENESS_FIELDS = { specialist: 10, parent: 5, organization: 8 } as const;

/** Four bands of completeness, in percent: [0, 25), [25, 50), [50, 75), [75, 100]. */
export const COMPLETENESS_BANDS = ["b0", "b25", "b50", "b75"] as const;
export type CompletenessBand = (typeof COMPLETENESS_BANDS)[number];

export type DashboardQuery = {
  period: DashboardPeriod;
  orgStatus: OrgStatus | null;
  orgType: OrgType | null;
  orgCity: string | null;
  orgPage: number;
};

type Query = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined): string | undefined => (typeof v === "string" ? v : undefined);
const pick = <T extends string>(list: readonly T[], v: string | undefined): T | null =>
  v !== undefined && (list as readonly string[]).includes(v) ? (v as T) : null;

/** Unknown or repeated values fall back to the defaults; nothing from the query reaches SQL unchecked. */
export function parseDashboardQuery(q: Query): DashboardQuery {
  const rawPeriod = Number(one(q.period));
  const period = (DASHBOARD_PERIODS as readonly number[]).includes(rawPeriod) ? (rawPeriod as DashboardPeriod) : DEFAULT_PERIOD;
  const city = one(q.city);
  const rawPage = Number(one(q.page));
  return {
    period,
    orgStatus: pick(ORG_STATUSES, one(q.status)),
    orgType: pick(ORG_TYPES, one(q.type)),
    orgCity: city !== undefined && /^[a-z_]{1,30}$/.test(city) ? city : null,
    orgPage: Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 1000 ? rawPage : 1,
  };
}

/** Whole percent of `filled` out of `total`, clamped to 0–100. */
export function completenessPct(filled: number, total: number): number {
  if (!(total > 0) || !Number.isFinite(filled)) return 0;
  return Math.round((Math.min(Math.max(filled, 0), total) / total) * 100);
}

export function completenessBand(pct: number): CompletenessBand {
  if (pct < 25) return "b0";
  if (pct < 50) return "b25";
  if (pct < 75) return "b50";
  return "b75";
}

export type CompletenessSummary = { total: number; average: number; bands: Record<CompletenessBand, number> };

/** From a histogram "profiles with N items filled" to the four bands and the average percent. */
export function summarizeCompleteness(hist: { filled: number; count: number }[], fields: number): CompletenessSummary {
  const bands: Record<CompletenessBand, number> = { b0: 0, b25: 0, b50: 0, b75: 0 };
  let total = 0;
  let sum = 0;
  for (const { filled, count } of hist) {
    if (!(count > 0)) continue;
    const pct = completenessPct(filled, fields);
    bands[completenessBand(pct)] += count;
    total += count;
    sum += pct * count;
  }
  return { total, average: total > 0 ? Math.round(sum / total) : 0, bands };
}

/** Share of `n` in `total` as a whole percent (0 when there is nothing to share). */
export function share(n: number, total: number): number {
  return total > 0 ? Math.round((n / total) * 100) : 0;
}
