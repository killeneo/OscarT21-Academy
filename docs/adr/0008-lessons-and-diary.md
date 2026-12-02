# ADR 0008: Regular lessons and the lesson diary (test version)

Status: implemented 2026-12-01 at the product owner's request, not committed yet. The diary is a **test version** and
is labelled so in the interface.

## Context

The owner asked for three connected features:

- a specialist's weekly free time;
- fixed weekly lessons that a parent books after the specialist accepts a request;
- a lesson diary with the topic, homework, a grade and a comment for each lesson.

The owner's choices:

- lessons are **fixed weekly slots** (for example Mon and Thu 16:00–17:00 every week), not one-off appointments;
- the diary lives **for now as the `/[lang]/diary` section of the same application**, with its code isolated so that
  it can move to a subdomain (`app.…`) later.

## Decisions

1. **Free time uses the child's format.** `specialist_profiles.availability` / `availability_tz` (migration 0018)
   store the same 30-minute-grid weekly slots as a child's availability (0017). The same editor and the same
   validation (`lib/cabinet/availability.ts`) are used. Free time is not public: it is used only to offer slots to the
   parent of an accepted request.
2. **Booking reuses the existing accept action.** There is no new request status. After `accept`, the parent sees
   the free windows on the request page:
   - the specialist's free time, intersected with the time of the chosen child;
   - minus everything already booked for that specialist or that child.

   The parent picks up to 7 weekly slots of 30–180 minutes. The server checks everything again in one transaction.
3. **Time zones.** Everything is compared in "UTC week minutes". The six launch zones have no daylight saving time,
   so fixed offsets are exact; a unit test checks them against `Intl`. A series stores its slots in the specialist's
   zone at booking time.
4. **Double booking is impossible by construction.** `lesson_slot_holds` keeps one row per booked 30-minute UTC cell.
   Unique indexes on `(specialist_profile_id, cell)` and `(child_id, cell)` reject a second booking even when two
   requests run at the same time. The booking also locks the request row and the specialist profile row. Holds are
   deleted when a series is cancelled.
5. **Who may do what** (server-side, derived from the session):
   - book: only the parent of an accepted request, for their own child;
   - read a series: its two sides only;
   - cancel: either side;
   - everyone else gets `404`.

   Cancelling or completing the request ends its series. The other side is notified: `lesson_booked` and
   `lesson_cancelled` go to the other side, `diary_entry` goes to the parent.
6. **What the specialist sees about the child:**
   - the label the parent chose, the age and the help directions;
   - the lesson plan and the contact name from the request.

   No names, diagnoses or documents of children are stored, so none can be shown.
7. **Diary.** `diary_entries` (migration 0020) has one entry per series and lesson date: the topic, homework, a grade
   1–5 and a comment. Only the specialist of an active series writes, edits and deletes entries. The parent reads.
   Everyone else gets `404`. Saving the same date again edits the entry. The grade is optional, and the interface
   asks to grade effort, not to compare children. Entries of a cancelled series stay read-only.
8. **The diary is a section of the main app, not a subdomain yet.** The session cookie is `__Host-session` in
   production (ADR 0001). A `__Host-` cookie cannot carry a `Domain` attribute, so it is never sent to `app.<domain>`.
   A diary on a subdomain would need its own sign-in:
   - either a shared parent-domain cookie, which weakens the protection `__Host-` gives against sibling subdomains;
   - or a token hand-off or SSO flow between the two hosts.

   That is a security design of its own and is not worth doing for a test version. So the diary is the `/[lang]/diary`
   section and reuses the session. To keep the later move cheap, its code is isolated:
   - `lib/diary/` and `components/diary/`;
   - routes `app/[lang]/diary/**` and `app/api/diary/**`.

   The only dependency is lesson series (`lib/lessons/service.ts`).

## Consequences

- Changing free time never cancels booked lessons. The booked slots stay until a side cancels them.
- If a parent deletes a child record, the series stays and shows "child record removed". The specialist keeps the
  time held until someone cancels the series.
- Moving the diary to a subdomain later requires the following:
  - a cross-host authentication design, decided in its own ADR;
  - the diary routes moved into the new app;
  - API calls moved to `/api/diary/**` on that host, with CORS and CSRF rules;
  - the same database tables, or an API to them.

## Rollback

Delete the new code and routes, then run:

```sql
DROP TABLE diary_entries;
DROP TABLE lesson_slot_holds, lesson_series;
DELETE FROM notifications WHERE kind IN ('lesson_booked', 'lesson_cancelled', 'diary_entry');
-- restore notifications_kind_check without the three kinds (keep kinds added by later migrations)
ALTER TABLE specialist_profiles DROP COLUMN availability, DROP COLUMN availability_tz;
```
