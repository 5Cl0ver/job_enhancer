# Field data (spec 049 PR B)

Job data for every field, so the app knows what a nurse, a welder or a
teacher does without AI: a job title → its occupations, a level hint, and the
skill words postings for that work name. Read by `lookup.py`.

| File | What | Source |
|---|---|---|
| `titles.json.gz` | normalized job title → O*NET-SOC codes (best first) | O*NET Job Titles, Sample of Reported Titles, Occupation Data |
| `occupations.json.gz` | code → title, Job Zone, related occupations, sample titles, skill words | O*NET Occupation Data, Job Zones, Related Occupations, Sample of Reported Titles, Software Skills, Knowledge, Transferable Skills |
| `field_terms.json` | posting words per field (by O*NET-SOC code prefix) | written by hand for Job Enhancer; not from O*NET |

## Rebuild

From `backend/`:

```bash
python scripts/build_field_data.py              # downloads O*NET 31.0
python scripts/build_field_data.py --zip db.zip # a text-database zip you have
```

The same input gives the same bytes (sorted keys, gzip without a time stamp).

## Credit and changes

This app includes information from the O*NET® 31.0 Database by the U.S.
Department of Labor, Employment and Training Administration (USDOL/ETA), used
under the [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) license.
Job Enhancer has modified all or some of this information. USDOL/ETA has not
approved, endorsed, or tested these modifications. O*NET® is a trademark of
USDOL/ETA.

**What we changed**: a subset only (no task, ability, work-context or
interest data); titles lowercased, accents, level words ("Senior", "II"),
shift and work-mode words and brackets removed, and re-indexed by that form;
at most 5 occupations per title, 10 related occupations and 10 sample titles
per occupation; software examples cut to 12 per occupation (hot and
in-demand first), generic software categories reduced to their acronyms
("EMR"), vendor names dropped as a second spelling ("Epic Systems" → "epic");
knowledge areas (importance ≥ 3.5) and hard skills (importance ≥ 3.0)
rewritten in the words postings use ("Customer and Personal Service" →
"customer service"); soft skills left out.

The credit is also served at `GET /v1/about/credits` and shown in the app
under Settings › About.

## Not yet

- **ESCO** (EU, 28 languages, CC BY 4.0): the download link is emailed on
  request. `build_field_data.py --esco` is the hook (`add_esco`, TODO).
- **Licenses and certifications** (CareerOneStop): left out until their terms
  are confirmed.
