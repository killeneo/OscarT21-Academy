# ADR 0004: Notifications

Status: implemented 2026-11-26 (TZ v2.0 section 4 steps 6 and 9; cabinet modules 4 and 5 "Уведомления").

## Decisions

1. **Events.** A new request notifies the specialist (`request_new`); a request status change notifies the other
   side and never the actor (`request_status`: the parent hears about review / accept / decline / complete, the
   specialist about a cancellation); a moderator's decision notifies the specialist (`verification_decision`).
   The row is written in the same transaction as the event.
2. **No personal content in notifications.** A row holds the kind, the related object's id and a status code. The
   text is built from translations on display. Names, phones, comments and moderator reasons stay on the pages that
   already check access (`/requests`, `/verification`); notifications only link there.
3. **E-mail copies** go out after the response (`afterResponse`) over the SMTP transport (ADR 0001) to active accounts
   with a confirmed address. They contain the same generic text and a link, plus where to switch them off. Users turn
   them off and pick their language in `/settings` (`users.notify_email`, `users.locale`; the language is remembered
   at password and Google sign-up, Russian otherwise). Telegram-only accounts have no address and see notifications
   on the site only.
4. **On the site:** `/[lang]/notifications` (own rows only, paginated) and an unread counter in the signed-in header
   whose accessible name includes the number. Marking read accepts only the user's own ids.

Not in this step: SMS and Telegram bot messages (TZ 10.4 lists them as integrations; each needs a provider decision),
notifications about payments and courses (those modules do not exist yet).

## Rollback

Migration `0013` is additive and documents its rollback. Removing the `notify(...)` calls in the request and
verification services returns them to their previous behaviour.
