# 093 tasks

- [x] T1 Turn the nine-digit rule around; fold every unseen character, dash
      and digit script; wider masks; words in five languages (both copies).
- [x] T2 Shared cases: every attacker input, must-save answers, wordings.
- [x] T3 `never_keep` on every write and read route (custom answers, taught
      boxes, facts, profile fields, wordings, Apply results).
- [x] T4 Write net over every text column; core writes; registry test.
- [x] T5 Migration `o093a1b2c3d4`: SQL functions, scrub, CHECKs.
- [x] T6 Scrub at start and daily; admin line "Social Security numbers
      stored: 0".
- [x] T7 Ways out: logs, database errors, 422 replies, résumé text, prompts,
      saved pages, connector, export.
- [x] T8 Job Catcher: all of a box's words; split boxes; typed-box memory;
      review, step report, saved page, photo; fetch and storage nets; panel.
- [x] T9 Job Catcher 0.98.2; manifests; full suites and both scores.

## Not closed, and why

- **An old Job Catcher is not turned away.** The app now holds every write
  to the full rule whoever sends it, so an old version can no longer get a
  number saved. A version gate would also stop a browser that has not
  updated yet from saving anything at all. What is left: a page photo taken
  by a version before 0.98.2 hides fewer boxes.
- **Pictures cannot be read.** A photo is taken with private boxes hidden
  (and not taken at all when the page could not be checked); once it is a
  picture, nothing can check it.
- **A lone "6789", "123" or "45" with no words anywhere** cannot be told
  from any other short number. It is refused under any box, group, name or
  placeholder that says what it is, and when it sits in three boxes side by
  side.
- **Three-two-four with "/" ":" "_" inside a sentence that names nothing**
  ("see 123/45/6789 in the log") is left alone: links, doses and scores look
  the same. As a whole answer it is refused.
- **Base64, hex, a reversed number, look-alike letters other than o/l/I,
  Chinese numerals**: not chased; the box rules stand in front of them.
- **A security question's answer** is a secret when the box, its group or
  its section says "security question"; not by its subject ("first pet"),
  which ordinary forms and this repo's own tests also ask.
- **Date of birth** is unchanged, as asked.
- **False blocks kept because loosening opens a hole** (131, listed in the
  cases file under `false_block_hole_closed`): a phone written 3-2-4 with no
  "+", an order or licence number shaped 3-2-4, "Tax ID" answered "N/A".
- **The database does not apply the nine-digit rule to a custom profile
  field or a history row**: what was asked lives in another table. The app
  applies it there.
- **The database's word list for nine digits is wider than the app's** (it
  looks for "job", "tel", "pay" anywhere in the row's words): the app is
  the strict one, the CHECK is the last net.
- **A statement that sets a value inside ON CONFLICT ... DO UPDATE, or raw
  SQL text**, does not pass the statement hook; the database's CHECKs and the
  daily scrub are the layers there.
- **The daily scrub does not read job postings, e-mail subjects or saved
  pages at rest** (large; never the user's answers). They are scrubbed as
  they are written and again on their way out.
- **Saved jobs and résumés are not rewritten at rest** (a note, a résumé's
  text and pieces, a made document): a look-alike there would be replaced
  for good. They are scrubbed as they are written and on every way out; the
  clean-up logs how many rows it would have changed.
- **Still kept as an answer, each for a reason**: nine digits glued to a
  letter or a handle ("A123456789", "wren.123456789", "no.123456789"); a
  long sentence (over 40 characters) with nine digits and no naming word,
  as an answer (the AI, the connector and the export lose the number);
  two boxes "12345" and "6789" with no words anywhere; three answers
  "123", "45", "6789" sent in one request under labels that name nothing.
- **A box labelled "Number" with `autocomplete="tel"`** is a phone box on
  the page (not hidden in a photo), but its nine digits are not learned or
  taught: an answer is kept only by the box's own words or a name that says
  "phone".
- **A saved page is checked more slowly than before** (a 1 MB page takes
  seconds, inside the request).
- **A résumé file itself** still holds what it held: only the text read out
  of it is scrubbed. The user is not told yet.
- **Rows an older version kept under a question that is now a secret by its
  words** (a licence number) are never read again but are not deleted: only
  a value that is a number is deleted.
- **The host's own request log** is outside the app.
- Job Catcher's page rules were proven on built pages (happy-dom), not on a
  live site in a real browser.
