"""No AI answer ever fills or checks (spec 087 FR-14, D2, T101).

The matcher's AI fallback (``suggest._ai_match``) used to turn a sure AI
answer into ``check`` (filled, marked to check); answer once's AI step used
to fill. Both are at most an offer now.
"""

import pytest

from app.profile import catalog, matcher, suggest
from app.profile.interfaces import Match, Question, Suggestion


def _field_for_onsite() -> str:
    key = "avail.on_site"
    assert catalog.field(key) is not None
    return key


@pytest.mark.parametrize("sure", [True, False])
def test_a_sure_or_unsure_ai_answer_is_only_ask(sure):
    key = _field_for_onsite()
    q = Question(
        id="m",
        text="Are you able to work on site five days a week?",
        kind="radio",
        options=("Yes", "No"),
    )
    assert matcher.ai_keeps(q, key)
    m = Match("m", None, None, 0.0, decision="fallback")
    out = suggest._ai_match(q, m, Suggestion(1, key, sure, "used"))
    assert out.layer == "ai"
    assert out.decision == "ask"
    assert out.decision not in {"fill", "check"}


def test_no_ai_match_is_ever_fill_or_check():
    """Every field the fallback may name, sure or not."""
    q = Question(id="m", text="Tell us one thing", kind="text", options=())
    m = Match("m", None, None, 0.0, decision="fallback")
    for key in suggest.allowed_fields():
        for sure in (True, False):
            out = suggest._ai_match(q, m, Suggestion(1, key, sure, "used"))
            if out.layer == "ai":
                assert out.decision not in {"fill", "check"}, (key, out)
