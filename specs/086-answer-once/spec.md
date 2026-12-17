# Spec 086: answer once, Write it for me, review with sources

**Base:** origin/main 02130f18 (#261, AI on by default, merged).

## The owner's goal (2026-12-17)

"If I answer one question in one application, I should never have to answer
it again on others. Not just for simple questions, for everything."

Like a good assistant: Job Catcher learns the user's own questions, answers
the same and similar ones again by MEANING (any wording, any site), and at the
end shows everything before the user sends. Essay boxes get an AI draft from
that job's saved posting and the résumé confirmed for that job; the user taps
to use it.

Today's gap (085-E live run): the same site reuses answers (5 of 5), but
across sites only the ~95 catalog fields carry over. The user's own one-off
questions are kept tied to their wording and never fill a differently worded
question elsewhere (cross-site carry = 0).

## Three parts, three pull requests

- **A. Answer once** (this spec's first PR): a past answer reused by meaning.
- **B. Write it for me**: an AI draft for an essay box, from this job's posting
  and this job's résumé; the user taps to use it.
- **C. Review with sources**: before Submit, every box of every page with where
  its answer came from ("Your profile", "Your answer on <site> (<date>)", "AI
  draft", "Typed by you", "Left for you").

## The rule this narrows (needs the owner's OK before A merges)

Spec 071 C and SC-005 say no AI ever sees the user's earlier questions. A
narrows that to: **the AI may see the wording and choices of the user's own
past questions** (after `strip_pii`, with the companies of their saved jobs
replaced by "<company>", and with every private wording left out), **never a
value**. The value is filled locally, after the match. While the owner
decides, the switch is on for the owner's own account only.

## Shared rules (A, B, C)

- Each part has a server switch: `off`, `pilot` or `on`, plus `ai: on|off` for A
  and B. No row yet = `pilot` with `ai: on`. `pilot` is on for the owner
  (`settings.admin_email`, case and spaces aside) and the listed users, and
  off for everyone else. Only admin can change it (others get 403). The AI step
  also needs the person's own Smart boost.
- A wrong fill is worse than no fill. Whatever is not sure is a one-tap card.
- No test reaches NVIDIA. One real-key check per AI change, by a script that
  never prints the key and uses no production database.
- Fixtures from recorded real pages, every personal value taken out.

## A. Answer once

**What the user sees.** On a new site, a question they answered before in other
words is filled when Job Catcher is sure, with "Your answer on <site>
(<date>)" on its row. Otherwise the box's row offers: *On <site> (<date>) you
answered "<past question>": <answer>. Use it here?* — **Use it**, **Not the same
question**, **Dismiss**. "Use it" makes that wording theirs: the next site that
asks it that way fills exactly.

**Never part of it:** pay, work authorization and visas, checks and records,
age and birth, self-ID, health, secrets, signatures and agreements (every
existing detector, plus a new guard). A question about "here" (worked here,
applied to us, how did you hear) is only answered from the same company or
job. A job's essay never goes to another job; a general essay is a card at
most.

**Sure means all of these:** the AI picked that past question, sure, with the
same polarity; the answer types fit; nothing tells the two apart locally
(a number, a currency, a time zone, a place, a skill, who is asked about, a
verb like relocate vs travel, a degree or kind of job, a name the short lists
do not know such as Snowflake vs Databricks); no one-sided "not"/"unwilling" on a yes/no; the
answer isn't a time-bound one older than 60 days; it is not an essay or over
200 characters; and on the page it fits the box's own choices exactly (the
same label, a decline, or a bare Yes/No; every item of a list; a plain number
inside exactly one range).

**Learning.** A meaning fill the user leaves as it is is noted as the AI's link
(untrusted: never an exact fill on its own). One the user changes keeps the
new answer under the new question, and that pair is only offered from then
on. "Not the same question" stops it for good. The profile page (My answers)
lists every pair with Undo.

**Speed.** A runs outside the rules matcher (its speed test is unchanged), once
a page, with 4 s for the AI. A box A fills or cards never goes to the sealed
AI pass; a box A has nothing for still does.

## Built

- **A (PR "Answer once", branch `086-answer-once`)**: backend
  `profile/answer_once.py`, `answer_once_guard.py`, `answer_once_switch.py`,
  `api/v1/answer_once.py` (`POST /v1/answers/answer-once`, `…/verdict`,
  `…/pairs`, `…/switch`), `read.own_values`, `profile_wordings.choices` and
  `profile_meaning_pairs` (one additive migration), the data export; Job
  Catcher 0.87.0 `autofill/answerOnce.js`, `background/answerOnce.js`, the
  session's answer-once step, the card (`AnswerOnceCard.tsx`); the app's admin
  switch and the My answers list. Real-key check:
  `backend/scripts/check_answer_once.py`.
- **A review fix (same PR)**: the local check now also tells apart a degree
  or kind of job (Bachelor's vs Master's, full-time vs part-time) and a name
  the short lists don't know (Snowflake vs Databricks, React vs React
  Native), so a model that wrongly calls them the same gives a card, never a
  fill. The same tool in other words still fills.
