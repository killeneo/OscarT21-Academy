// Administration dashboard: database work. Server-only; the page checks that the session user is an administrator
// before calling anything here.
//
// Only aggregates leave this module, except the organization list (an organization's own name, type, city and
// status, which moderators see anyway). No names, e-mails or contacts of people; children appear only as one count,
// never broken down by age, needs or directions (sensitive data, see CLAUDE.md section 5). Demo profiles are
// synthetic and are counted apart from real ones.
import { db } from "@/lib/auth/db";
import {
  COMPLETENESS_FIELDS, DASHBOARD_TZ, ORG_PAGE_SIZE, summarizeCompleteness,
  type CompletenessSummary, type DashboardPeriod, type DashboardQuery,
} from "./dashboard-rules";

export type Count = { key: string; n: number };

export type DashboardOverview = {
  users: { total: number; byKind: Count[]; byStatus: Count[]; byRole: Count[]; emailUnverified: number; noEmail: number };
  requests: { total: number; byStatus: Count[] };
  messages: number;
  lessons: { active: number; cancelled: number };
  children: number;
  complaints: { open: number; total: number };
  sessions: { active: number; users1d: number; users7d: number; users30d: number };
};

export type ProfileStats = {
  specialists: { total: number; demo: number; published: number; byCategory: Count[]; byCity: Count[]; byStatus: Count[]; byGender: Count[] };
  parents: { total: number; withQuestionnaire: number; withChildren: number; byCity: Count[]; byGender: Count[]; byRelation: Count[] };
  organizations: { total: number; byType: Count[]; byCity: Count[]; byStatus: Count[] };
};

export type Completeness = { specialists: CompletenessSummary; parents: CompletenessSummary; organizations: CompletenessSummary };

export type ActivityDay = {
  day: string;
  registrations: number;
  requests: number;
  messages: number;
  lessons: number;
  complaints: number;
  decisions: number;
};

export type OrgRow = {
  id: string;
  name: string;
  orgType: string;
  city: string;
  status: string;
  ownerId: string;
  ownerStatus: string;
  filled: number;
  createdAt: Date;
  updatedAt: Date;
  submittedAt: Date | null;
};

const counts = (rows: { key: string | null; n: number }[]): Count[] => rows.map((r) => ({ key: r.key ?? "", n: r.n }));
const sum = (list: Count[]) => list.reduce((a, c) => a + c.n, 0);

/** Profiles that are real and belong to someone (demo profiles and profiles of erased accounts are left out). */
const REAL_SPECIALIST = "NOT p.is_demo AND p.user_id IS NOT NULL";
const PARENTS = "SELECT r.user_id FROM user_roles r JOIN users u ON u.id = r.user_id WHERE r.role = 'parent' AND u.account_kind = 'person'";

const SPECIALIST_FILLED = `(
    (p.first_name <> '' AND p.last_name <> '')::int + (p.headline <> '')::int + (p.bio <> '')::int
  + (p.education <> '')::int + (p.qualification <> '')::int + (p.photo_id IS NOT NULL)::int
  + (EXISTS (SELECT 1 FROM specialist_services s WHERE s.specialist_profile_id = p.id))::int
  + (jsonb_array_length(p.availability) > 0)::int
  + (p.contact_phone <> '' OR p.contact_telegram <> '' OR p.contact_email <> '')::int
  + (EXISTS (SELECT 1 FROM verification_documents d WHERE d.specialist_profile_id = p.id))::int)`;
const PARENT_FILLED = `(
    (pp.user_id IS NOT NULL)::int + (u.city IS NOT NULL)::int + (u.gender IS NOT NULL)::int
  + (coalesce(cardinality(pp.goals), 0) > 0)::int
  + (EXISTS (SELECT 1 FROM child_profiles c WHERE c.parent_user_id = u.id))::int)`;
const ORG_FILLED = `(
    (o.description <> '')::int + (o.address <> '')::int + (o.phone <> '')::int + (o.website <> '')::int
  + (o.public_email <> '')::int + (o.services <> '')::int + (o.programs <> '')::int + (cardinality(o.audiences) > 0)::int)`;

export async function getOverview(): Promise<DashboardOverview> {
  const pool = db();
  const [users, roles, requests, totals, sessions] = await Promise.all([
    pool.query<{ kind: string; status: string; unverified: boolean; no_email: boolean; n: number }>(
      `SELECT account_kind::text AS kind, status::text AS status,
              (email IS NOT NULL AND email_verified_at IS NULL) AS unverified, (email IS NULL) AS no_email, count(*)::int AS n
         FROM users GROUP BY 1, 2, 3, 4`,
    ),
    pool.query<{ key: string; n: number }>(
      `SELECT r.role::text AS key, count(*)::int AS n FROM user_roles r JOIN users u ON u.id = r.user_id
        WHERE u.account_kind = 'person' GROUP BY 1 ORDER BY 2 DESC, 1`,
    ),
    pool.query<{ key: string; n: number }>("SELECT status::text AS key, count(*)::int AS n FROM service_requests GROUP BY 1 ORDER BY 2 DESC, 1"),
    pool.query<{ messages: number; lessons_active: number; lessons_cancelled: number; children: number; complaints_open: number; complaints: number }>(
      `SELECT (SELECT count(*) FROM request_messages WHERE deleted_at IS NULL)::int AS messages,
              (SELECT count(*) FROM lesson_series WHERE status = 'active')::int AS lessons_active,
              (SELECT count(*) FROM lesson_series WHERE status = 'cancelled')::int AS lessons_cancelled,
              (SELECT count(*) FROM child_profiles)::int AS children,
              (SELECT count(*) FROM complaints WHERE status IN ('new', 'in_review'))::int AS complaints_open,
              (SELECT count(*) FROM complaints)::int AS complaints`,
    ),
    // Sessions end on sign-out and expiry, so sign-ins are not kept as history: this is who has a live session.
    pool.query<{ active: number; d1: number; d7: number; d30: number }>(
      `SELECT count(*)::int AS active,
              count(DISTINCT user_id) FILTER (WHERE last_seen_at > now() - interval '1 day')::int AS d1,
              count(DISTINCT user_id) FILTER (WHERE last_seen_at > now() - interval '7 days')::int AS d7,
              count(DISTINCT user_id) FILTER (WHERE last_seen_at > now() - interval '30 days')::int AS d30
         FROM sessions WHERE expires_at > now()`,
    ),
  ]);

  const byKind = new Map<string, number>();
  const byStatus = new Map<string, number>();
  let emailUnverified = 0;
  let noEmail = 0;
  for (const r of users.rows) {
    byKind.set(r.kind, (byKind.get(r.kind) ?? 0) + r.n);
    byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + r.n);
    if (r.unverified) emailUnverified += r.n;
    if (r.no_email) noEmail += r.n;
  }
  const toCounts = (m: Map<string, number>) => [...m].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
  const t = totals.rows[0];
  const s = sessions.rows[0];
  const requestCounts = counts(requests.rows);
  return {
    users: { total: sum(toCounts(byKind)), byKind: toCounts(byKind), byStatus: toCounts(byStatus), byRole: counts(roles.rows), emailUnverified, noEmail },
    requests: { total: sum(requestCounts), byStatus: requestCounts },
    messages: t.messages,
    lessons: { active: t.lessons_active, cancelled: t.lessons_cancelled },
    children: t.children,
    complaints: { open: t.complaints_open, total: t.complaints },
    sessions: { active: s.active, users1d: s.d1, users7d: s.d7, users30d: s.d30 },
  };
}

export async function getProfileStats(): Promise<ProfileStats> {
  const pool = db();
  const [spec, specTotals, parents, parentTotals, orgs] = await Promise.all([
    pool.query<{ dim: string; key: string | null; n: number }>(
      `SELECT 'category' AS dim, p.category AS key, count(*)::int AS n FROM specialist_profiles p WHERE ${REAL_SPECIALIST} GROUP BY 2
       UNION ALL SELECT 'city', p.city, count(*)::int FROM specialist_profiles p WHERE ${REAL_SPECIALIST} GROUP BY 2
       UNION ALL SELECT 'status', p.verification_status::text, count(*)::int FROM specialist_profiles p WHERE ${REAL_SPECIALIST} GROUP BY 2
       UNION ALL SELECT 'gender', p.gender, count(*)::int FROM specialist_profiles p WHERE ${REAL_SPECIALIST} GROUP BY 2
       ORDER BY 1, 3 DESC, 2`,
    ),
    pool.query<{ total: number; demo: number; published: number }>(
      `SELECT count(*) FILTER (WHERE ${REAL_SPECIALIST})::int AS total, count(*) FILTER (WHERE p.is_demo)::int AS demo,
              count(*) FILTER (WHERE ${REAL_SPECIALIST} AND p.is_published)::int AS published
         FROM specialist_profiles p`,
    ),
    pool.query<{ dim: string; key: string | null; n: number }>(
      `WITH parents AS (${PARENTS})
       SELECT 'city' AS dim, u.city AS key, count(*)::int AS n FROM parents x JOIN users u ON u.id = x.user_id GROUP BY 2
       UNION ALL SELECT 'gender', u.gender, count(*)::int FROM parents x JOIN users u ON u.id = x.user_id GROUP BY 2
       UNION ALL SELECT 'relation', pp.relation, count(*)::int FROM parents x JOIN parent_profiles pp ON pp.user_id = x.user_id GROUP BY 2
       ORDER BY 1, 3 DESC, 2`,
    ),
    pool.query<{ total: number; questionnaire: number; children: number }>(
      `WITH parents AS (${PARENTS})
       SELECT count(*)::int AS total,
              count(*) FILTER (WHERE EXISTS (SELECT 1 FROM parent_profiles pp WHERE pp.user_id = x.user_id))::int AS questionnaire,
              count(*) FILTER (WHERE EXISTS (SELECT 1 FROM child_profiles c WHERE c.parent_user_id = x.user_id))::int AS children
         FROM parents x`,
    ),
    pool.query<{ dim: string; key: string; n: number }>(
      `SELECT 'type' AS dim, org_type AS key, count(*)::int AS n FROM organizations GROUP BY 2
       UNION ALL SELECT 'city', city, count(*)::int FROM organizations GROUP BY 2
       UNION ALL SELECT 'status', status::text, count(*)::int FROM organizations GROUP BY 2
       ORDER BY 1, 3 DESC, 2`,
    ),
  ]);
  const dim = (rows: { dim: string; key: string | null; n: number }[], d: string) => counts(rows.filter((r) => r.dim === d));
  const orgByStatus = dim(orgs.rows, "status");
  return {
    specialists: {
      ...specTotals.rows[0],
      byCategory: dim(spec.rows, "category"),
      byCity: dim(spec.rows, "city"),
      byStatus: dim(spec.rows, "status"),
      byGender: dim(spec.rows, "gender"),
    },
    parents: {
      total: parentTotals.rows[0].total,
      withQuestionnaire: parentTotals.rows[0].questionnaire,
      withChildren: parentTotals.rows[0].children,
      byCity: dim(parents.rows, "city"),
      byGender: dim(parents.rows, "gender"),
      byRelation: dim(parents.rows, "relation"),
    },
    organizations: { total: sum(orgByStatus), byType: dim(orgs.rows, "type"), byCity: dim(orgs.rows, "city"), byStatus: orgByStatus },
  };
}

export async function getCompleteness(): Promise<Completeness> {
  const pool = db();
  type Hist = { filled: number; count: number };
  const [spec, parents, orgs] = await Promise.all([
    pool.query<Hist>(`SELECT ${SPECIALIST_FILLED}::int AS filled, count(*)::int AS count FROM specialist_profiles p WHERE ${REAL_SPECIALIST} GROUP BY 1`),
    pool.query<Hist>(
      `SELECT ${PARENT_FILLED}::int AS filled, count(*)::int AS count
         FROM (${PARENTS}) x JOIN users u ON u.id = x.user_id LEFT JOIN parent_profiles pp ON pp.user_id = u.id GROUP BY 1`,
    ),
    pool.query<Hist>(`SELECT ${ORG_FILLED}::int AS filled, count(*)::int AS count FROM organizations o GROUP BY 1`),
  ]);
  return {
    specialists: summarizeCompleteness(spec.rows, COMPLETENESS_FIELDS.specialist),
    parents: summarizeCompleteness(parents.rows, COMPLETENESS_FIELDS.parent),
    organizations: summarizeCompleteness(orgs.rows, COMPLETENESS_FIELDS.organization),
  };
}

/**
 * One row per day of the period, oldest first, days counted in DASHBOARD_TZ. Each table is grouped once over the
 * period (no per-day subqueries).
 */
export async function getActivity(period: DashboardPeriod): Promise<ActivityDay[]> {
  const per = (table: string, where = "") =>
    `SELECT (created_at AT TIME ZONE $2)::date AS d, count(*)::int AS n FROM ${table}, since
      WHERE created_at >= since.t ${where} GROUP BY 1`;
  const { rows } = await db().query<ActivityDay>(
    `WITH since AS (SELECT (((now() AT TIME ZONE $2)::date - ($1::int - 1))::timestamp AT TIME ZONE $2) AS t),
          days AS (SELECT generate_series((now() AT TIME ZONE $2)::date - ($1::int - 1), (now() AT TIME ZONE $2)::date, interval '1 day')::date AS d),
          reg AS (${per("users")}),
          req AS (${per("service_requests")}),
          msg AS (${per("request_messages")}),
          les AS (${per("lesson_series")}),
          com AS (${per("complaints")}),
          vd AS (${per("verification_events", "AND actor_user_id IS NOT NULL AND to_status IN ('confirmed', 'rejected', 'needs_documents', 'blocked')")})
     SELECT to_char(days.d, 'YYYY-MM-DD') AS day,
            coalesce(reg.n, 0) AS registrations, coalesce(req.n, 0) AS requests, coalesce(msg.n, 0) AS messages,
            coalesce(les.n, 0) AS lessons, coalesce(com.n, 0) AS complaints, coalesce(vd.n, 0) AS decisions
       FROM days
       LEFT JOIN reg ON reg.d = days.d LEFT JOIN req ON req.d = days.d LEFT JOIN msg ON msg.d = days.d
       LEFT JOIN les ON les.d = days.d LEFT JOIN com ON com.d = days.d LEFT JOIN vd ON vd.d = days.d
      ORDER BY days.d`,
    [period, DASHBOARD_TZ],
  );
  return rows;
}

/** One page of organizations with the filters of the dashboard, most recently changed first. */
export async function listOrganizations(q: DashboardQuery): Promise<{ rows: OrgRow[]; total: number }> {
  const where = `($1::text IS NULL OR o.status::text = $1) AND ($2::text IS NULL OR o.org_type = $2) AND ($3::text IS NULL OR o.city = $3)`;
  const args = [q.orgStatus, q.orgType, q.orgCity];
  const [list, total] = await Promise.all([
    db().query<{
      id: string; name: string; org_type: string; city: string; status: string; owner_user_id: string; owner_status: string;
      filled: number; created_at: Date; updated_at: Date; submitted_at: Date | null;
    }>(
      `SELECT o.id, o.name, o.org_type, o.city, o.status::text AS status, o.owner_user_id, u.status::text AS owner_status,
              ${ORG_FILLED}::int AS filled, o.created_at, o.updated_at, o.submitted_at
         FROM organizations o JOIN users u ON u.id = o.owner_user_id
        WHERE ${where}
        ORDER BY o.updated_at DESC, o.id
        LIMIT ${ORG_PAGE_SIZE} OFFSET $4`,
      [...args, (q.orgPage - 1) * ORG_PAGE_SIZE],
    ),
    db().query<{ n: number }>(`SELECT count(*)::int AS n FROM organizations o WHERE ${where}`, args),
  ]);
  return {
    total: total.rows[0].n,
    rows: list.rows.map((r) => ({
      id: r.id, name: r.name, orgType: r.org_type, city: r.city, status: r.status, ownerId: r.owner_user_id,
      ownerStatus: r.owner_status, filled: r.filled, createdAt: r.created_at, updatedAt: r.updated_at, submittedAt: r.submitted_at,
    })),
  };
}

/** Category names for the specialists table, in every language the category has. */
export async function categoryNames(): Promise<Map<string, Record<string, string>>> {
  const { rows } = await db().query<{ slug: string; name: Record<string, string> }>("SELECT slug, name FROM specialist_categories");
  return new Map(rows.map((r) => [r.slug, r.name]));
}

/** What waits for a staff decision: the same queues the moderation section opens by default (demo profiles excluded). */
export type Attention = { specialists: number; organizations: number; complaints: number };

export async function getAttention(): Promise<Attention> {
  const { rows } = await db().query<Attention>(
    `SELECT (SELECT count(*) FROM specialist_profiles WHERE verification_status = 'awaiting_moderation' AND NOT is_demo)::int AS specialists,
            (SELECT count(*) FROM organizations WHERE status = 'pending')::int AS organizations,
            (SELECT count(*) FROM complaints WHERE status IN ('new', 'in_review'))::int AS complaints`,
  );
  return rows[0];
}
