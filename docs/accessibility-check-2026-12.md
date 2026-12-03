# Accessibility check: keyboard and screen-reader semantics (December 2026)

**Date:** 2026-12-03. **Branch:** `feature/verification-documents` (commit `2f4a84b` plus uncommitted work of another
session that did not touch the checked components). **Locale:** `ru`. **Environment:** local dev server, Chromium-based
browser pane, desktop 1024 px and mobile 320 px. **Accounts:** synthetic dev accounts (`*.dev@example.test`) plus one
temporary draft specialist, removed afterwards.

## What this check is and is not

- **Done:** a keyboard-only pass through the main user flows (real `Tab`, `Shift+Tab`, `Enter`, arrows, `Escape`,
  `Ctrl+Enter` key presses), recording focus order and visible focus; inspection of what assistive technology receives
  (accessible names, labels, descriptions, live regions, dialogs, landmarks, headings, titles) on 22 pages for
  anonymous, parent, specialist and admin roles.
- **Not done:** listening with a real screen reader (NVDA, JAWS, VoiceOver, TalkBack). The accessibility tree shows
  what a screen reader is *given*, not how each reader *speaks* it. Hands-free modes (dwell click, voice control) and
  sessions with disabled users were not run. Display modes (contrast, large text) were covered by the
  [December audit](security-audit-2026-12.md) and not repeated.
- This is not a WCAG 2.1 AA conformance claim.

## Result

**Overall: a keyboard user can complete every checked flow, and the semantics a screen reader needs are in place.** One
defect blocks smooth keyboard use of the accessibility panel itself (A11Y-02). The rest are minor.

| Flow | Keyboard | Screen-reader semantics |
|---|---|---|
| Home page, header, footer, FAQ | Pass | Pass |
| Mobile menu (320 px) | Pass: `aria-expanded`, `Esc` closes, focus returns | Pass, no horizontal scroll |
| Accessibility panel | **Fail (A11Y-02)** | Pass: `role=dialog`, named |
| Login | Pass | Pass, error announced (doubled, A11Y-05) |
| Registration | Pass | Pass: `fieldset`/`legend` for role, hint linked |
| Specialist catalog and filters | Pass: filters apply with a button, no auto-submit | Pass: all fields labelled, results count in a live region |
| Specialist profile | Pass | Pass: clean heading outline (A11Y-04 for title) |
| Complaint dialog | Pass: modal, focus inside, trapped, `Esc` returns focus | Pass: `fieldset`/`legend`, labelled |
| Requests list | Pass | Pass (A11Y-06 for link text) |
| Request chat | Pass: `Ctrl+Enter` sends, message menu with arrows and `Esc` | Pass: "message sent" and "new message from …" announced |
| Verification upload (specialist) | Pass: focus moves to the file field on error | Pass with a gap (A11Y-03) |
| Cabinets: parent, specialist; admin, moderation, complaints | Pass | Pass: one `main`, one `h1`, named navigation |

## Findings

### A11Y-02: focus does not enter the accessibility panel (high, WCAG 2.4.3)
`components/a11y-panel.tsx:281` renders the panel (`role="dialog"`) *before* its trigger button (`:372`) in the DOM,
and opening it does not move focus. After `Enter` on "Настройки доступности" focus stays on the button; the next `Tab`
leaves the page and wraps to the skip link. A keyboard user only reaches the settings with `Shift+Tab`, which nothing
suggests. `Esc` closing and returning focus works.
**Fix:** move focus to the first control (or the panel heading) when it opens, or render the panel after the button.

### A11Y-03: upload error is announced but not linked to the field (low, WCAG 3.3.1 / 1.3.1)
`components/verification-forms.tsx:101` sets `aria-invalid` on the file input, but `aria-describedby` points only to
the hint. The error ("Выберите файл.") is read once, then lost: returning to the field reads "invalid" without the
reason. **Fix:** add the error element's id to `aria-describedby` while an error is shown (the chat composer already
does this).

### A11Y-04: page titles of personal pages lack the subject (low, WCAG 2.4.2)
The specialist profile is titled "Профиль специалиста — YONMA-YON.UZ" and the request chat "Переписка — …"
(`app/[lang]/specialists/[id]/page.tsx:11`, `app/[lang]/requests/[id]/page.tsx:13`). Screen-reader users switching
tabs or browsing history cannot tell profiles or chats apart. **Fix:** put the name first, e.g.
"Нигора Тестова — профиль специалиста".

### A11Y-05: some errors are announced twice (low)
A `role="alert"` paragraph sits inside an `aria-live="polite"` container (`components/auth-form.tsx:123-125`,
`components/verification-forms.tsx:70-72`, `:175-177`). Some screen readers read the message twice. **Fix:** keep
one of the two.

### A11Y-06: repeated "Переписка" link text in the requests list (low, WCAG 2.4.9 AAA, usability)
Each request card has a link named just "Переписка". It passes AA through the list-item context, but in a screen
reader's links list all of them look the same. **Fix:** add the specialist's or parent's name to the accessible name.

### A11Y-07: diary heading reads as one word (low)
`components/diary/diary-pages.tsx:54` and `:114` put the "Тест" badge right after the heading text with no space, so
the heading is exposed as "Дневник занятийТест". **Fix:** add a space or a visually hidden separator.

### A11Y-08: every own chat message is a tab stop (low, usability)
Own messages have `tabindex="0"` (for the action menu) and come before the composer. In a long chat a keyboard user
tabs through every own message to reach the message field. **Fix:** a roving tabindex (one stop for the list, arrows
inside it), or put the composer before the history in tab order.

### Notes (not defects)
- The skip link works in Chromium: the next `Tab` lands inside `main`. Some browsers and screen readers (older Safari,
  iOS VoiceOver) also need `tabindex="-1"` on `<main id="main">` to move the reading position; adding it costs nothing.
- The floating "Настройки доступности" button is outside any landmark and at 320 px covers part of the content near
  the bottom-left corner. This is acceptable under WCAG 2.1. It would matter under WCAG 2.2 (2.4.11 "Focus Not
  Obscured").
- `/ru/lessons` has no index page (404); lessons are reached from requests. Nothing was checked there.
- Courses and video do not exist yet, so captions, transcripts and the media player were not checked.

## Fixes (2026-12-03, same day)

All findings A11Y-02 to A11Y-08 were fixed and rechecked with the keyboard in the browser pane. Typecheck and lint are
clean, and the test suite passed (248/248).

- **A11Y-02:** when the panel opens, focus moves to its heading (`tabIndex=-1`). The panel is now labelled by that
  heading. Rechecked: `Enter` on the button lands on "Доступность", and `Tab` continues inside the panel.
- **A11Y-03:** while the upload error is shown, the file field's `aria-describedby` points to the error first, then
  the hint.
- **A11Y-04:** new `components/document-title.tsx` puts the name in front of the title on the client. It renders only
  inside the already authorized part of the profile and request pages, so route metadata stays name-free, as before.
  The titles are now "Нигора Тестова — Профиль специалиста — …" and "Нигора Тестова — Переписка — …".
- **A11Y-05:** the inner `role="alert"`/`role="status"` was dropped wherever the message sits inside an always-present
  `aria-live` container (32 places in 19 components). Each message is now announced once, through the container.
  Not done in `components/admin-forms.tsx`, which another session was editing at the time: apply the same change
  there.
- **A11Y-06:** chat links in the requests list are named "Переписка — <name>" (with the unread count when there is
  one).
- **A11Y-07:** a space separates the heading text from the "Тест" badge.
- **A11Y-08:** the message list is one tab stop (a roving tabindex over messages that have a menu). `↑`/`↓`/`Home`/
  `End` move between messages, and the last focused message stays the tab stop. The menu hint mentions the arrows in
  all five locales. The staff read-only view is unchanged.

## Good patterns worth keeping
- Modal complaint dialog: native `<dialog>`, focus on the first field, trap, `Esc`, focus returns to the trigger.
- Chat: polite live region for sent and incoming messages (the message list itself is not live, so it is not reread
  on each poll); an ARIA menu on a message (`Enter`/`Shift+F10`, arrows, `Esc`); the field hint states the shortcuts.
- Forms: visible `<label>` on every field, `fieldset`/`legend` for radio groups, correct `autocomplete`, the
  "Показать пароль" toggle uses `aria-pressed`.
- Visible focus outline on every focusable element checked, including inside composite controls (the search box
  outlines its container).

## Recommended next steps
1. Apply the A11Y-05 change to `components/admin-forms.tsx` once the other work there lands.
2. A session with a real screen reader: NVDA + Chrome/Firefox on Windows and TalkBack on Android cover most of the
   target audience. Script: register, find a specialist, send a request, chat, file a complaint, upload a document.
3. 2-3 moderated sessions with disabled users (blind or low vision, motor impairment using hands-free mode) before
   any public claim about accessibility.
4. Add an automated check to CI (for example axe-core in the existing test suite). This needs approval as a new
   dev dependency.
