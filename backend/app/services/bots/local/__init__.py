"""Job bots' "Local companies" (spec 046 D, FR-023): employers near the
bot's place found by code, no AI.

- ``discover``: nearby employers from open map data, a search engine (when
  the app has a key) and the user's own companies.
- ``careers``: each company's careers page and applicant system, or the job
  postings written into its pages (JSON-LD).
- ``fetch``: reading companies' sites safely (SSRF rules, robots.txt).
- ``run``: the engine's "local_companies" step.
"""

import json
from functools import cache
from pathlib import Path

_DATA = Path(__file__).parent / "data"


@cache
def table(name: str) -> dict:
    """A data table in ``data/`` (``fields.json``)."""
    return json.loads((_DATA / name).read_text(encoding="utf-8"))
