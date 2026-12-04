# Gamification ideas (draft, not approved)

Status: ideas only. Nothing here is implemented or scheduled. Each idea needs a product decision, a privacy check and an
accessibility review before it becomes a task.

## Principles

The platform serves children with special educational needs, their families and the specialists who work with them.
Motivation mechanics that work for a general audience can hurt here, so every idea must pass these rules:

1. **No comparison between children.** No leaderboards, rankings, "best student of the week" or public scores. A child
   is compared only with their own earlier self, and only where the family wants that.
2. **Effort over result.** Reward showing up, trying, finishing a homework attempt — not grades or speed. A child who
   progresses slowly must get the same amount of positive feedback.
3. **No loss mechanics.** No streaks that reset, no lives, no "you will lose your reward", no countdown timers. Missed
   lessons happen for medical and family reasons; the system must never punish them.
4. **Adult in control.** The parent decides whether the child sees any game elements at all (off by default for the
   child view), and can hide them at any time. Specialists can turn them off for a student.
5. **Accessible by design.** Every reward has a text equivalent for screen readers, nothing relies on colour, sound or
   animation alone, animations respect `prefers-reduced-motion`, sounds are off by default and never carry meaning that
   is not also shown as text. Symbols are simple and high-contrast; texts are short and plain (easy-read where possible).
6. **Data minimisation.** Rewards are derived from data the platform already has (lessons held, diary entries). No new
   behavioural tracking, no time-on-task measurement of children, nothing shared outside the family and the
   specialist. No gamification data is sent to analytics with a child identifier.
7. **No money and no dark patterns.** Nothing can be bought, no paid boosts, no notifications designed to pull the child
   back into the app.

## Ideas for children (shown through the parent's account)

| Idea | What it is | Why it helps | Risks / notes |
|---|---|---|---|
| Sticker album | After each lesson the specialist can give one sticker from a small set ("tried hard", "was brave", "helped a friend"). The album only grows. | Concrete, visual praise tied to effort; easy to explain to a young child. | Must not become a grade. The set of stickers is about effort and behaviour, never about results. Text label for each sticker. |
| Growing picture | A calm picture (a tree, a garden, a house) that gains one element per attended lesson or finished homework. | Shows progress over time without numbers. | Never shrinks or withers. Optional, parent-controlled. |
| "I can" cards | Small goals the specialist and parent agree on ("say my name", "button my coat"). When reached, the card moves to the "I can" shelf. | Makes individual goals visible; celebrates small steps that matter to the family. | Goals are written by adults without diagnoses; stored like diary entries and visible only to the family and the specialist. |
| Homework with a choice | The specialist offers two or three ways to do the same task (draw, say, show). The child picks one. | Autonomy is a strong, low-pressure motivator. | Needs a richer homework model than the current text field. |
| Celebration screen | A short, quiet "well done" after a finished homework, with a text and an optional voice line. | Immediate feedback. | Reduced motion, no flashing, can be switched off. |
| Calendar of lessons for the child | The week shown with simple symbols (who, what, when), readable to a child with the parent. | Predictability lowers anxiety for many children. | Builds on the existing lesson calendar; no extra data. |

Mechanics to **avoid** for children: leaderboards, public badges, streaks, timers, random rewards (loot boxes), virtual
currency, avatars that can be "hurt", sounds as the only feedback.

## Ideas for specialists

| Idea | What it is | Why it helps | Risks / notes |
|---|---|---|---|
| Profile completeness meter | A checklist of what makes a profile useful to parents (photo, bio, services, free time, documents). | Directly improves the catalogue and the number of good requests. | Already partly present as onboarding steps; extend, do not duplicate. |
| Response-time hint | A private hint ("you usually answer within a day") and a gentle reminder for requests waiting longer than N days. | Families wait less. | Private only; never a public ranking. Must not pressure specialists into answering at night. |
| Course and certificate milestones | Visible progress through platform courses and earned certificates on the profile. | Encourages professional development; gives parents a trust signal. | Depends on the LMS and certificates modules (later phases). |
| Diary consistency | A private monthly summary: lessons held, diary entries written, homework given. | Helps the specialist keep the family informed. | Not shown to parents or the public as a score; no penalties. |
| Thank-you notes from families | A parent can send a short thank-you (from a fixed list or free text, moderated) after a series of lessons. | Meaningful recognition that is not a rating. | Must not replace or skew verified reviews. Moderation needed for free text. |
| Peer badges for contribution | For specialists who publish materials or help moderate content later. | Builds a professional community. | Later phase; needs content moderation workflow. |

Mechanics to **avoid** for specialists: public rankings by number of clients or income, badges that can be bought,
metrics that reward short or rushed lessons.

## What would be needed before building anything

- A decision on which ideas go into which release, and who owns the content (sticker sets, texts, pictures).
- A short privacy assessment: rewards for children are data about children; storage, retention and deletion must
  follow the same rules as the diary.
- Accessibility review of the visual elements with real users (parents and children with different needs), not only
  automated checks.
- A switch in parent settings and a per-student switch for specialists, both off for the child view by default.
- Measuring success without tracking children: e.g. share of scheduled lessons that happen, number of diary entries,
  parent survey answers.
