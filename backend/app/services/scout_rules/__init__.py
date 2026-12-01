"""The job bots' brain (spec 046, PR A): pure rules that decide and score jobs
with no AI and no network.

- ``facts``   the shapes that go in and out (criteria, row facts, decisions)
- ``levels``  how senior a title reads, from ``levels.json`` (any language)
- ``pay``     pay in any currency and period, normalized to yearly
- ``place``   remote / hybrid / on-site and where, from ``regions.json``
- ``years``   years of experience a posting asks for (a flag, never a drop)
- ``posted``  how long ago a job was posted
- ``decide``  keep or drop a results row or an opened posting, with a reason
- ``score``   a 0–10 rule score with its parts and plain-words reasons

Every rule keeps a job it can't decide: only a clear hit drops.
"""

from app.services.scout_rules.decide import decide_posting, decide_row, flags
from app.services.scout_rules.facts import (
    Criteria,
    Drop,
    Flag,
    Keep,
    Posting,
    RowFacts,
    TrackRules,
)
from app.services.scout_rules.score import Score, score

__all__ = [
    "Criteria",
    "Drop",
    "Flag",
    "Keep",
    "Posting",
    "RowFacts",
    "Score",
    "TrackRules",
    "decide_posting",
    "decide_row",
    "flags",
    "score",
]
