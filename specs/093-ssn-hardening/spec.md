# 093: a Social Security number, never again (hardening)

**Why.** On 2026-12-22 the owner's real Social Security number was learned as a
saved answer under a box called "Identification Number". Spec 092 fixed that
case (a number shaped 3-2-4 is refused whatever the box is called). Three
attackers then tried to get one through anyway and found many ways. The
owner's words: "Really make sure that it would never happen again, even by
name, numbers, anything. Really be secure about it."

**What must be true after this.**

1. **By number, any box.** A whole answer that is exactly nine digits (marks
   between them allowed) is never learned, kept, served or sent, whatever the
   label says, a blank label included. Only a box that clearly asks for
   something else may hold nine digits: a phone, a ZIP or postal code, pay,
   an employee, requisition or order style number. A ZIP+4 (5-4) is never
   one. A number split over three boxes (3, 2, 4) and a lone last-4 box
   beside them are never read.
2. **By name.** A box that names a Social Security number or any part of it,
   or a sibling secret (ITIN, national, government or tax ID, passport,
   driving licence, bank account, routing, card, security code, PIN,
   password), in English, Spanish, French, Portuguese and German, with the
   usual abbreviations and typos, by its label, aria-label, placeholder,
   name, id, autocomplete or type: Job Catcher never reads the value, and the
   app refuses any answer under such a question. Date of birth is handled
   elsewhere and is not changed.
3. **The database.** Its own rule also refuses masked forms and whole
   nine-digit answers on every answer table.
4. **Every other store.** Résumé text, notes, bug reports, saved pages, fill
   history, apply runs, bot results, Ask history, email text, logs, exports:
   the number is replaced by "[removed]" on the way in and on the way out.
   A résumé or a job is never refused or lost over it.
5. **Every way out.** API replies, the connector, AI prompts, logs, errors,
   the account export, Job Catcher's messages, panel, photos, saved pages
   and every request it can make.
6. **A standing proof.** Admin health shows "Social Security numbers stored:
   0", and a test fails when a new text column appears with no guard.
7. **One shared cases file** drives the app's rule, Job Catcher's rule and
   the database's rule; every attacker input is in it.

**Must keep working.** Phone numbers (US and foreign), ZIP and ZIP+4, dates,
pay, years, employee and requisition numbers in an ordinary question.

**When a hole and a false block conflict, the hole is closed.** Known cost:
a phone written 3-2-4 with no "+" ("030 12 3456") and an order number shaped
3-2-4 are still refused.
