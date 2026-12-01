"""Job data for every field (spec 049 PR B, research R7).

A prebuilt subset of the O*NET® 31.0 Database (CC BY 4.0, modified: see
``README.md``) made by ``backend/scripts/build_field_data.py``, plus our own
hand-written posting words per field (``field_terms.json``). ``lookup`` reads
them: a job title → its occupations, a level hint, and the skill words that
kind of work names. Pure, no network, no AI.
"""
