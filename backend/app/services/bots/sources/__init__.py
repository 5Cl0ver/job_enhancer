"""The job bots' server sources (spec 046, FR-013/015/016), one module each
behind ``base.Source``: company job feeds first, then job APIs.

Board sources (Indeed, ZipRecruiter, LinkedIn) are not here: they're read in
the user's own browser by Job Catcher (046 C), from the engine's work orders.
"""

from app.services.bots.sources.apis import Adzuna, Jobicy, JSearch, Remotive
from app.services.bots.sources.ashby import Ashby
from app.services.bots.sources.base import (
    API,
    FEED,
    Item,
    Query,
    Source,
    SourceError,
)
from app.services.bots.sources.greenhouse import Greenhouse
from app.services.bots.sources.lever import Lever
from app.services.bots.sources.recruitee import Recruitee
from app.services.bots.sources.smartrecruiters import SmartRecruiters
from app.services.bots.sources.workday import Workday

# One per applicant system, keyed by ``CompanyFeed.ats``.
FEEDS: dict[str, Source] = {
    s.name: s
    for s in (Greenhouse(), Lever(), Ashby(), SmartRecruiters(), Recruitee(), Workday())
}
# In the order a run tries them: keyed ones with full coverage first.
APIS: tuple[Source, ...] = (Adzuna(), JSearch(), Remotive(), Jobicy())

LABELS = {
    **{name: s.label for name, s in FEEDS.items()},
    **{s.name: s.label for s in APIS},
    "local_companies": "Local companies",
}
ATTRIBUTION = {s.name: s.attribution for s in APIS if s.attribution}

__all__ = [
    "API",
    "APIS",
    "ATTRIBUTION",
    "FEED",
    "FEEDS",
    "LABELS",
    "Item",
    "Query",
    "Source",
    "SourceError",
]
