# 093 plan

One rule, three copies held together by one cases file
(`backend/tests/data/ssn_cases.json`):

- `backend/app/services/ssn_guard.py` (the number) and `secret_answers.py`
  (the words; `never_keep` is THE one check every write and read asks);
- `extension/src/autofill/classify/ssn.js` and `secrets.js` (the same,
  pattern for pattern; `neverKeep`, `secretField` over ALL of a box's words);
- the database: SQL functions `je_ssn_fold`, `je_has_ssn`, `je_ssn_scrub`,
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
