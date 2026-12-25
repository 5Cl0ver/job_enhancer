# 093 plan

One rule, three copies held together by one cases file
(`backend/tests/data/ssn_cases.json`):

- `backend/app/services/ssn_guard.py` (the number) and `secret_answers.py`
  (the words; `never_keep` is THE one check every write and read asks);
- `extension/src/autofill/classify/ssn.js` and `secrets.js` (the same,
  pattern for pattern; `neverKeep`, `secretField` over ALL of a box's words);
- the database: SQL functions `je_ssn_fold`, `je_has_ssn`,
  `je_ssn_answer`, `je_ssn_json`, written by `ssn_guard.pg_functions()` and
  made by alembic `o093a1b2c3d4` (additive; scrub, then CHECK NOT VALID,
  then VALIDATE).

Layers, outermost first:

1. Job Catcher never reads a private box (label, aria-label, title,
   placeholder, name, id, test id, legend, section, help, mask, split boxes).
2. Job Catcher's background checks again before it keeps or sends anything
   (fetch net, storage, review list, step report, saved page, photo).
3. Every app route asks `never_keep` with every word the box had.
4. The write net (`app/models/ssn_events.py`): answer tables refuse; every
   other text column is scrubbed, with a short written list of exemptions.
   Core (non-ORM) writes to guarded tables go through the same scrub.
5. The database's CHECKs.
6. On the way out: replies, the connector, AI prompts, logs, errors, export.
7. The scrub at start and once a day; the admin count.

Tests: the shared cases (Python, JS, Postgres), a registry test over every
text column, route tests on SQLite, the migration on local Postgres 17 (a
throwaway `ssn093_*` database, also with prepared statements off).

## Second round (three reviewers, before the merge)

A break-in reviewer, a no-harm reviewer and a whole-PR reviewer each found
blockers in the first cut. What changed:

- **Only a box's own words can let nine digits be.** A label or question
  says "something else" when it names a phone or a ZIP (by the word's stem,
  so "Telefonnummer", "Telemóvel", "Numéro de portable" count), names pay
  and asks for no "number", or holds an ordinary word right before "ID",
  "number", "no", "#" or "code" ("Employee ID", "Order number"). An ordinary
  word in passing says nothing ("Number (for payroll)"). Never beside
  "social", "background check", "federal" or "tax".
- **A name, an id, a test id, a section, a legend or a group can only
  refuse.** The one thing a name may say is "phone" or "zip" as a whole
  word. `type="tel"` proves nothing. On a page, `autocomplete="tel"` still
  marks a phone box; in a stored fingerprint it never lets nine digits
  through.
- **A taught box is judged by every word Job Catcher sends**: label,
  placeholder and aria-label (its own words), name, id and test id (names),
  autocomplete (can only refuse), section (can only refuse: a short answer
  of digits under a section that names an ID; any answer under a password,
  card or security-question section; "Payment card" over "Number").
- **Three boxes side by side** are found whatever wraps each box (up to six
  levels), and by a label for the first box or a short line above the row.
- **The migration rewrites text with the app's own rule, by key**, so only
  the number changes. The database's functions only find; `je_ssn_scrub` is
  gone. The database folds every character the app folds.
- **Saved jobs and résumés are never rewritten at rest**: no migration, no
  CHECK, and the daily clean-up only counts there (`ssn_scrub.KEPT_AS_IS`).
- **The clean-up never holds the server up**: the database finds the rows,
  a page of 50 at a time, the rule in a worker thread.
- **The statement net keeps the caller's statement** (ON CONFLICT,
  RETURNING) when it cleans a row of a multi-row INSERT.
- **Job Catcher's own storage**: a number is never judged (a tab id can be
  nine digits long); text is judged as an answer, or under a name that is
  not one of Job Catcher's own bookkeeping names.
- **"Green card holder" is not a card**; "Swift code", "CNH" and "CSC" are
  secrets only as a short label.
- The 092 CHECK on the two tables with JSON answers is made again with
  today's reader (an emoji before a date was refused by the database).

