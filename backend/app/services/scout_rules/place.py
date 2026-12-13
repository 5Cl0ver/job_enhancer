"""Where a job is and whether it fits the search (spec 046, research R5).

``read_place`` turns a row's place ("Remote (US)", "Hybrid work in Denver,
CO 80202", "Berlin, Deutschland", "Remote - EMEA", "Toronto, ON or New
York, NY") into a mode (remote / hybrid / onsite / unknown), the places it
names and the regions it names. Names come from ``regions.json``.

``fits`` judges a read against the search. It never uses coordinates (v1):
a place is clearly outside only when it names another country, a region
without the search's country, or — for a tight radius — a state that is
neither the search's nor a neighbor. Every place named must be clearly
outside for a drop; anything it can't read keeps the job.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from functools import cache

from app.services.scout_rules.facts import NO_REMOTE, REMOTE_ONLY
from app.services.scout_rules.text import fold, padded, table

REMOTE, HYBRID, ONSITE, UNKNOWN = "remote", "hybrid", "onsite", "unknown"
# A radius this wide (miles) can reach across states: a state never drops.
WIDE_RADIUS = 100

_SEGMENTS = re.compile(r"\s+(?:or|oder|ou|and|und|y)\s+|\s*&\s*|[;|•/()\[\]]|\s[-–—]\s")
_ABBR = re.compile(r"^[A-Za-z]{2,4}$")
# "Washington" alone is the state (WA); only "Washington, DC" / "Washington
# D.C." is the capital, read as one name.
_WASHINGTON_DC = re.compile(r"\bwashington\s*,?\s*d\.?\s*c\b\.?", re.IGNORECASE)
# A US county or parish ("Franklin County", Adzuna's form): read as the US
# for a US search, never a place that can't be read (spec 082).
_COUNTY = re.compile(r"^\S.* (?:county|parish)$")


@dataclass(frozen=True)
class Spot:
    """One place a row names. Any part may be None."""

    country: str | None = None
    state: str | None = None
    city: str | None = None


@dataclass(frozen=True)
class PlaceRead:
    mode: str = UNKNOWN
    spots: tuple[Spot, ...] = ()
    regions: tuple[str, ...] = ()
    worldwide: bool = False

    @property
    def country(self) -> str | None:
        """The one country every spot agrees on, else None."""
        found = {s.country for s in self.spots}
        return found.pop() if len(found) == 1 else None

    @property
    def state(self) -> str | None:
        found = {(s.country, s.state) for s in self.spots}
        if len(found) == 1:
            return found.pop()[1]
        return None

    @property
    def named(self) -> bool:
        return bool(self.spots or self.regions or self.worldwide)

    @property
    def unreadable(self) -> bool:
        """It names a place that can't be told ("Kraków" not in the table):
        "Place unclear". Naming none ("Remote", nothing) isn't."""
        return any(s.country is None and s.state is None for s in self.spots)


@dataclass(frozen=True)
class PlaceFit:
    """``ok`` True (fits), False (clearly outside: ``reason`` + ``why``) or
    None (can't tell: keep)."""

    ok: bool | None
    reason: str | None = None
    why: str = ""


@cache
def _tables() -> dict:
    data = table("regions.json")
    countries: dict[str, str] = {}
    for code, info in data["countries"].items():
        for name in info["names"]:
            countries[fold(name)] = code
    state_names: dict[str, tuple[str, str]] = {}
    state_abbr: dict[str, list[tuple[str, str]]] = {}
    for country, states in data["states"].items():
        for abbr, names in states.items():
            for name in names:
                state_names[fold(name)] = (country, abbr)
            if country in data["abbreviations"]:
                state_abbr.setdefault(abbr, []).append((country, abbr))
    neighbors: dict[tuple[str, str], set[str]] = {}
    for country, table_ in data["neighbors"].items():
        for state, near in table_.items():
            for other in near:
                neighbors.setdefault((country, state), set()).add(other)
                neighbors.setdefault((country, other), set()).add(state)
    regions: dict[str, str] = {}
    region_countries: dict[str, frozenset[str]] = {}
    for key, info in data["regions"].items():
        region_countries[key] = frozenset(info["countries"])
        for name in info["names"]:
            regions[fold(name)] = key
    cities = {fold(k): (v[0], v[1]) for k, v in data["cities"].items()}
    modes = {
        mode: sorted((fold(w) for w in words), key=lambda w: -len(w.split()))
        for mode, words in data["modes"].items()
    }
    return {
        "countries": countries,
        "currency": {c: i["currency"] for c, i in data["countries"].items()},
        "codes": frozenset(data["countries"]),
        "state_names": state_names,
        "state_abbr": state_abbr,
        "neighbors": neighbors,
        "regions": regions,
        "region_countries": region_countries,
        "cities": cities,
        "worldwide": frozenset(fold(w) for w in data["worldwide"]),
        "modes": modes,
        "fillers": sorted(
            (fold(w) for w in data["fillers"]), key=lambda w: -len(w.split())
        ),
    }


def currency_of(country: str | None) -> str | None:
    if not country:
        return None
    return _tables()["currency"].get(country.upper())


def country_code(name: str | None) -> str | None:
    """A country's ISO code from its code or name in any listed language
    ("US", "United States", "Deutschland" → "DE"); None when unknown."""
    text = (name or "").strip()
    if len(text) == 2 and text.upper() in _tables()["codes"]:
        return text.upper()
    return _tables()["countries"].get(fold(text)) if text else None


def region_countries(region: str) -> frozenset[str]:
    return _tables()["region_countries"].get(region, frozenset())


def names_a_mode(text: str | None) -> bool:
    """Does the text name any work mode at all (one, or two that conflict)?"""
    return bool(text) and bool(_modes_found(text))


def _mode(text: str) -> str:
    found = _modes_found(text)
    # One clear mode decides; "Remote or Hybrid", "Remote (hybrid optional)",
    # "Remote, occasional on-site" name two and can't be told.
    return found.pop() if len(found) == 1 else UNKNOWN


def _modes_found(text: str) -> set[str]:
    t = _tables()["modes"]
    p = padded(text)
    found: set[str] = set()
    # Longest words first, each taken out once read: "hybrid remote" (Indeed's
    # wording for hybrid) is one mode, not two.
    for word, mode in sorted(
        ((w, m) for m, ws in t.items() for w in ws), key=lambda wm: -len(wm[0])
    ):
        if f" {word} " in p:
            found.add(mode)
            p = p.replace(f" {word} ", " _ ")
    return found


def _strip(words: str, phrases: list[str]) -> str:
    p = f" {words} "
    for phrase in phrases:
        while f" {phrase} " in p:
            p = p.replace(f" {phrase} ", " ")
    return " ".join(p.split())


def _clean(part: str) -> str:
    """A part with modes and numbers (zip codes, "3 locations") taken out."""
    t = _tables()
    words = " ".join(w for w in fold(part).split() if not w.isdigit())
    return _strip(words, [w for ws in t["modes"].values() for w in ws])


def _resolve_abbr(
    abbr: str, country: str | None, city_country: str | None, hint: str | None
) -> tuple[str | None, str | None, bool]:
    """(country, state, conflict) for a short code like "TX", "ON", "DE"."""
    t = _tables()
    abbr = abbr.upper()
    as_state = {c: s for c, s in t["state_abbr"].get(abbr, [])}
    is_code = abbr in t["codes"] or abbr == "UK"
    code = "GB" if abbr == "UK" else abbr
    if country:
        if country in as_state:
            return country, as_state[country], False
        return country, None, not (is_code and code == country)
    if city_country:
        if city_country in as_state:
            return city_country, as_state[city_country], False
        if is_code and code == city_country:
            return city_country, None, False
    if hint and hint in as_state:
        return hint, as_state[hint], False
    if hint and is_code and code == hint:
        return hint, None, False
    if len(as_state) == 1 and not is_code:
        c, s = next(iter(as_state.items()))
        return c, s, False
    if is_code and not as_state:
        return code, None, False
    return None, None, True


_TRAILING_CODE = re.compile(r"^(.*[a-z].*?)\s+([A-Z]{2,3})(?:\s+\d{3,6})?\s*$")


def _parts(raw: str) -> list[str]:
    """Comma parts, with a trailing state code split off a part that has no
    comma before it ("Sydney NSW 2000" → "Sydney", "NSW")."""
    out: list[str] = []
    for part in raw.split(","):
        m = _TRAILING_CODE.match(part.strip())
        if m and not _lookup(_clean(part)):
            out.extend((m.group(1), m.group(2)))
        else:
            out.append(part)
    return out


def _segment(raw: str, hint: str | None) -> tuple[Spot | None, list[str], bool]:
    """One place in a row: (spot, regions, worldwide)."""
    t = _tables()
    country = state = city = None
    regions: list[str] = []
    worldwide = False
    unknown: list[str] = []
    conflict = False
    abbrs: list[str] = []
    for part in reversed(_parts(raw)):
        words = _clean(part)
        if not words:
            continue
        if words in t["worldwide"]:
            worldwide = True
            continue
        if _COUNTY.match(words):
            if hint == "US":
                conflict = conflict or (country is not None and country != "US")
                country = "US"
            continue
        # A state code that is also a filler word ("Maplecrest, OR",
        # "Carmel, IN") is the state, not "or" / "in" — only when the part is
        # that code alone, never inside "REMOTE OR HYBRID".
        alone = part.strip()
        code = alone == words.upper() and alone in t["state_abbr"]
        # Fillers out otherwise: "NY HQ" → "ny".
        key = words if _lookup(words) or code else _strip(words, t["fillers"])
        if not key:
            continue
        letters = re.sub(r"[^A-Za-z]", "", key)
        if key in t["worldwide"]:
            worldwide = True
        elif key in t["regions"]:
            regions.append(t["regions"][key])
        elif key in t["countries"]:
            found = t["countries"][key]
            conflict = conflict or (country is not None and country != found)
            country = found
        elif key in t["state_names"] and abbrs and not city:
            # A state's name before a state code is a town ("Washington, PA").
            city = key
        elif key in t["state_names"]:
            c, s = t["state_names"][key]
            conflict = conflict or (country is not None and country != c)
            country, state = c, s
        elif (
            _ABBR.match(letters)
            and len(key.split()) == 1
            and (part.strip().isupper() or len(letters) <= 3)
            and key not in t["cities"]
        ):
            abbrs.append(letters)
        elif key in t["cities"]:
            city = key
        else:
            unknown.append(key)
            city = city or key
    city_country, city_state = t["cities"].get(city or "", (None, None))
    for abbr in abbrs:
        c, s, clash = _resolve_abbr(abbr, country, city_country, hint)
        if clash:
            conflict = True
            continue
        if c and city_country and c != city_country:
            # "London, ON", "Paris, TX": the code wins over a city name.
            city_country = city_state = None
        country = country or c
        state = state or s
    if country is None and city_country:
        country = city_country
    if state is None and city_country == country and city_state:
        state = city_state
    if conflict:
        return Spot(city=city), regions, worldwide
    if country or state or city:
        return Spot(country, state, city), regions, worldwide
    return None, regions, worldwide


def _lookup(words: str) -> bool:
    t = _tables()
    return any(words in t[k] for k in ("countries", "state_names", "regions", "cities"))


def _country_list(raw: str) -> list[str]:
    """A segment that lists countries or regions ("Belgium, France, Spain",
    "Canada, USA") is one place each, not one place that contradicts itself
    (spec 082 R3); any other segment stays whole ("Austin, TX")."""
    t = _tables()
    parts = [p for p in raw.split(",") if _clean(p)]
    if len(parts) < 2:
        return [raw]
    for part in parts:
        key = _clean(part)
        key = key if _lookup(key) else _strip(key, t["fillers"])
        if key not in t["countries"] and key not in t["regions"]:
            return [raw]
    return parts


def read_place(text: str | None, hint: str | None = None) -> PlaceRead:
    """A row's place. ``hint`` is the search's country, used only to read
    short codes ("WA" is Washington for a US search)."""
    if not text or not text.strip():
        return PlaceRead()
    text = _WASHINGTON_DC.sub("Washington DC", text)
    spots: list[Spot] = []
    regions: list[str] = []
    worldwide = False
    for raw in (p for seg in _SEGMENTS.split(text) if seg for p in _country_list(seg)):
        if not raw or not raw.strip():
            continue
        spot, regs, ww = _segment(raw, hint)
        if spot is not None and spot not in spots:
            spots.append(spot)
        regions.extend(r for r in regs if r not in regions)
        worldwide = worldwide or ww
    # A city named on its own next to a place that has a country ("Berlin
    # (Deutschland)") is the same place.
    if len(spots) > 1:
        known = [s for s in spots if s.country]
        loose = [s for s in spots if not s.country and not s.state]
        if len(known) == 1 and loose:
            spots = known
    return PlaceRead(_mode(text), tuple(spots), tuple(regions), worldwide)


def search_place(location: str | None, country: str | None = None) -> PlaceRead:
    """The search's own place ("Austin, TX", "Berlin", "Toronto, ON")."""
    read = read_place(location, (country or "").upper() or None)
    if country and not read.country:
        return PlaceRead(read.mode, (Spot(country.upper(), None, None),))
    return read


def _near_states(country: str, a: str, b: str) -> bool:
    return a == b or b in _tables()["neighbors"].get((country, a), set())


def _spot_outside(spot: Spot, country: str, state: str | None, tight: bool) -> bool:
    if spot.country is None:
        return False
    if spot.country != country:
        return True
    if not (tight and state and spot.state):
        return False
    if (country, state) not in _tables()["neighbors"]:
        # No neighbor table for this country: a state alone never drops.
        return False
    return not _near_states(country, state, spot.state)


def _label(read: PlaceRead) -> str:
    names = [r.upper() if len(r) <= 5 else r.title() for r in read.regions]
    for s in read.spots:
        names.append(
            ", ".join(x for x in (s.city and s.city.title(), s.state, s.country) if x)
        )
    return " / ".join(n for n in names if n)


def _office_named(read: PlaceRead) -> bool:
    """A remote place that also names a town or state."""
    return any(s.city or s.state for s in read.spots)


def fits(read: PlaceRead, criteria) -> PlaceFit:
    """Does a read place fit the search's place, radius and remote rule?"""
    rule = criteria.remote
    if rule == REMOTE_ONLY and read.mode in (ONSITE, HYBRID):
        word = "hybrid" if read.mode == HYBRID else "on-site"
        return PlaceFit(False, "not_remote", f"It's {word}; you want remote only")
    # Remote that also names a town ("Austin, TX (Remote eligible)", a
    # telecommute posting with an office) may be worked on-site there: kept.
    # A row whose own words are remote-only is dropped before this
    # (``decide._place``, spec 054).
    if rule == NO_REMOTE and read.mode == REMOTE and not _office_named(read):
        return PlaceFit(False, "remote", "It's remote; you want on-site or hybrid")
    country = criteria.search_country
    if not country or not read.named or read.worldwide:
        return PlaceFit(None if not read.named else True)
    regions_ok = [country in region_countries(r) for r in read.regions]
    if read.mode == REMOTE:
        # A remote job is open where it says: its countries and regions.
        if any(regions_ok) or any(s.country == country for s in read.spots):
            return PlaceFit(True)
        if any(s.country is None for s in read.spots):
            return PlaceFit(None)
        return PlaceFit(
            False, "too_far", f"Remote, but only in {_label(read)}; you're in {country}"
        )
    state = criteria.search_place.state
    radius = criteria.radius_miles
    tight = radius is not None and radius < WIDE_RADIUS
    outside = [not ok for ok in regions_ok] + [
        _spot_outside(s, country, state, tight) for s in read.spots
    ]
    if outside and all(outside):
        return PlaceFit(False, "too_far", f"In {_label(read)}, outside your area")
    if any(s.country == country for s in read.spots) or any(regions_ok):
        return PlaceFit(True)
    return PlaceFit(None)
