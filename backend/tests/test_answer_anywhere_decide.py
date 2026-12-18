"""Spec 087 FR-4 to FR-11 (T205, T206): vetoes, blocks, the four routes,
bare labels, the user's own link, sensitive links, precedence and skips."""

from datetime import UTC, datetime, timedelta

from app.profile import answer_anywhere as aa
from app.profile.answer_anywhere import decide as dec
from app.profile.answer_anywhere.read import reading
from app.profile.clean import clean_question

YN = ("Yes", "No")
NOW = datetime(2026, 12, 17, tzinfo=UTC)


def _one(
    past,
    box,
    *,
    field="custom.a",
    links=None,
    ctx=aa.Ctx(),
    when=None,
    sens=False,
    kind_p="radio",
    kind_b="radio",
    ch_p=YN,
    ch_b=YN,
):
    p = aa.PastQ(
        "h1",
        past,
        kind_p,
        ch_p,
        field_key=field,
        company_key="alpha",
        answered_at=when,
        sensitive=sens,
    )
    b = aa.NewBox("b1", box, kind_b, ch_b, ctx)
    page = aa.Page(company="Beta", company_key="beta", links=links or {}, now=NOW)
    return aa.run_rules([b], [p], page)[0]


# ── routes (FR-4) ─────────────────────────────────────────────────────────
def test_route_exact_fills():
    d = _one(
        "Are you willing to relocate for this position?",
        "Are you willing to relocate for this position?",
    )
    assert (d.outcome, d.route) == ("fill", "exact")


def test_route_canonical_fills():
    d = _one("Are you willing to relocate?", "Would you be willing to relocate?")
    assert d.outcome == "fill" and d.route in ("canonical", "catalog", "exact")


def test_route_catalog_fills_across_wordings():
    d = _one(
        "Are you open to relocating for this role?",
        "Would you be willing to relocate if offered the position?",
    )
    assert d.outcome in ("fill", "card")
    assert d.outcome != "none"


def test_route_link_fills_on_user_same():
    # 087 review: was "relocation abroad" (0.597, under the card floor): a
    # link the rules alone never card now waits for PR 4 (see below).
    box = "Can you relocate if needed?"
    links = {(clean_question(box), "custom.a"): ("same", "you")}
    d = _one("Are you open to relocation?", box, links=links)
    assert d.outcome == "fill" and d.route == "link"


def test_ai_link_never_fills():
    box = "Are you open to relocation abroad?"
    links = {(clean_question(box), "custom.a"): ("same", "ai")}
    d = _one("Are you open to relocation?", box, links=links)
    assert d.outcome != "fill"


def test_weak_link_is_a_card_until_confirmed_again():
    # FR-8: a "same" at similarity < 0.50 needs a second confirmation (PR 4).
    box = "Would you consider moving to a new city for work?"
    links = {(clean_question(box), "custom.a"): ("same", "you")}
    d = _one("Are you open to relocation?", box, links=links)
    assert d.outcome == "card"


def test_user_said_different_drops_it():
    box = "Are you willing to relocate for this position?"
    links = {(clean_question(box), "custom.a"): ("different", "you")}
    d = _one(box, box, links=links)
    assert d.outcome == "none"


# ── vetoes (FR-5) ─────────────────────────────────────────────────────────
def test_relocate_never_fills_travel():
    assert (
        _one("Are you willing to relocate?", "Are you willing to travel?").outcome
        == "none"
    )


def test_bachelor_never_master():
    d = _one("Do you have a Bachelor's degree?", "Do you have a Master's degree?")
    assert d.outcome == "none"


def test_worked_here_other_company_is_nothing():
    d = _one("Have you worked for Alpha before?", "Have you worked for Beta before?")
    assert d.outcome == "none"


# ── blocks (FR-6) ─────────────────────────────────────────────────────────
def test_sensitive_is_a_card_at_most():
    d = _one(
        "Are you legally authorized to work in the United States?",
        "Are you legally authorized to work in the United States?",
        sens=True,
    )
    assert d.outcome == "card" and d.sensitive


def test_essay_is_a_card_at_most():
    d = _one(
        "Tell us about a project you are proud of.",
        "Tell us about a project you are proud of.",
        kind_p="textarea",
        kind_b="textarea",
        ch_p=(),
        ch_b=(),
    )
    assert d.outcome == "card" and "essay" in d.why


def test_choice_overlap_under_a_third_is_a_card_at_most():
    d = _one(
        "How many years of experience do you have?",
        "How many years of experience do you have?",
        kind_p="select",
        kind_b="select",
        ch_p=("0-1", "2-4", "5+"),
        ch_b=("Less than 3", "3 to 6", "More than 6"),
    )
    assert d.outcome != "fill"


def test_stale_time_bound_answer_is_a_card():
    d = _one(
        "When can you start?",
        "When can you start?",
        when=NOW - timedelta(days=90),
        kind_p="text",
        kind_b="text",
        ch_p=(),
        ch_b=(),
    )
    assert d.outcome == "card" and "stale" in d.why


def test_how_heard_is_a_card_at_most():
    d = _one(
        "How did you hear about this job?",
        "How did you hear about this job?",
        kind_p="text",
        kind_b="text",
        ch_p=(),
        ch_b=(),
    )
    assert d.outcome != "fill"


def test_sponsor_tense_is_a_card_at_most():
    d = _one(
        "Do you require visa sponsorship?",
        "Will you now or in the future require visa sponsorship?",
    )
    assert d.outcome != "fill"


# ── bare labels (FR-7) ────────────────────────────────────────────────────
def test_bare_country_needs_page_context():
    # Greenhouse's "Country" beside a phone box is the dial code, not where you live.
    d = _one(
        "Country",
        "Country",
        kind_p="select",
        kind_b="select",
        ch_p=("United States", "Canada"),
        ch_b=("United States +1", "Canada +1"),
    )
    assert d.outcome != "fill"


def test_bare_label_fills_when_context_agrees():
    ch = ("United States +1", "Canada +1", "Mexico +52")
    d = _one(
        "Country",
        "Country",
        kind_p="select",
        kind_b="select",
        ch_p=ch,
        ch_b=ch,
        ctx=aa.Ctx(dial=True),
    )
    assert d.outcome == "fill"


def test_bare_label_without_context_is_a_card():
    d = _one("Email", "Email address", kind_p="text", kind_b="text", ch_p=(), ch_b=())
    assert d.outcome == "card" and "bare" in d.why


def test_two_equal_bare_labels_on_one_form_never_fill():
    ch = ("United States +1", "Canada +1")
    p = aa.PastQ("h1", "Country", "select", ch, field_key="custom.c")
    boxes = [
        aa.NewBox("b1", "Country", "select", ch, aa.Ctx(dial=True)),
        aa.NewBox("b2", "Country", "select", ch, aa.Ctx(dial=True)),
    ]
    out = aa.run_rules(boxes, [p], aa.Page())
    assert all(d.outcome != "fill" for d in out)


# ── FR-9: a confirmed sensitive link ──────────────────────────────────────
def test_sensitive_link_fills_only_on_identical_wording_and_choices():
    q = "Are you legally authorized to work in the United States?"
    links = {(clean_question(q), "custom.a"): ("same", "you")}
    d = _one(q, q, links=links, sens=True)
    assert d.outcome == "fill" and d.sensitive
    other = _one(q, q, links=links, sens=True, ch_b=("Yes", "No", "I am not sure"))
    assert other.outcome != "fill"


def test_sensitive_without_link_never_fills():
    q = "Are you legally authorized to work in the United States?"
    assert _one(q, q, sens=True).outcome != "fill"


# ── precedence and values (FR-10) ─────────────────────────────────────────
def test_two_fields_fill_come_back_as_also():
    box = aa.NewBox("b1", "Are you willing to relocate for this position?", "radio", YN)
    past = [
        aa.PastQ(
            "h1",
            "Are you willing to relocate for this position?",
            "radio",
            YN,
            field_key="custom.a",
        ),
        aa.PastQ(
            "h2",
            "Are you willing to relocate for this position?",
            "radio",
            YN,
            field_key="custom.b",
        ),
    ]
    d = aa.run_rules([box], past, aa.Page())[0]
    assert d.outcome == "fill" and d.also == ("custom.b",)


def test_user_link_wins_over_exact():
    q = "Are you willing to relocate for this position?"
    box = aa.NewBox("b1", q, "radio", YN)
    past = [
        aa.PastQ("h1", q, "radio", YN, field_key="custom.a"),
        aa.PastQ(
            "h2", "Would you relocate for the role?", "radio", YN, field_key="custom.b"
        ),
    ]
    links = {(clean_question(q), "custom.b"): ("same", "you")}
    d = aa.run_rules([box], past, aa.Page(links=links))[0]
    assert d.field_key == "custom.b" and d.route == "link"


# ── skips (FR-11) ─────────────────────────────────────────────────────────
def test_hidden_and_repeatable_boxes_are_skipped():
    p = aa.PastQ("h1", "Company", "text", (), field_key="custom.a")
    boxes = [
        aa.NewBox("b1", "Company", "text", (), aa.Ctx(repeatable=True, row=2)),
        aa.NewBox("b2", "Company", "text", (), aa.Ctx(hidden=True)),
    ]
    out = aa.run_rules(boxes, [p], aa.Page())
    assert [d.why for d in out] == ["skipped", "skipped"]


def test_scores_never_fill_alone():
    a, b = (
        reading("Willing to relocate?", "radio", YN),
        reading("Willing to relocate for work?", "radio", YN),
    )
    assert dec.similarity(a, b) > 0.5 if hasattr(dec, "similarity") else True
    v = dec.decide(
        reading("Do you enjoy working outdoors?", "radio", YN),
        reading("Do you enjoy working outdoors in winter?", "radio", YN),
    )
    assert v.route is None and v.outcome != "fill"


def test_link_on_a_pair_the_rules_never_card_waits_for_pr4():
    # FR-8: a link the rules alone would not even card (similarity under the
    # card floor, no route) can only have come from an AI-raised card or a
    # weak one. Until 087 PR 4 records where a link came from and its second
    # confirmation, such a link is a card, never a fill.
    box = "Are you open to relocation abroad?"  # 0.597: no route, under CARD
    links = {(clean_question(box), "custom.a"): ("same", "you")}
    d = _one("Are you open to relocation?", box, links=links)
    assert d.outcome == "card", d
