# Data Model: Knows you, organized (049)

## AboutMe (read model, no table)
résumé_text (type's résumé, else master) · past_titles[{title, employer, start, end}] (parsed_history) · years_total (from dates) · skills (résumé terms ∪ skills rows ∪ "Have it" ∪ type key skills) · certs/licenses · fields[] (detected) · place {city, region, country} · currency · min_pay · avoid_words · levels. Built per user (and per résumé type override); cached per request.

## Per-field data (repo JSON, `services/skills_data/<field>.json`)
`skills[]`, `certs[]` (licenses/certifications with aliases), `related_titles{title: [titles]}`, `soft[]` (excluded from scoring), optional `level_hints`. Fields: healthcare, trades, logistics, retail_food, education, finance, office, tech (extendable).

## Single source per fact (consolidation)
| Fact | Owner | Overrides |
|---|---|---|
| Minimum pay (amount, currency, period) | Profile (Me) | résumé type, bot |
| Place (city/region/country, radius, remote) | Profile | bot |
| Skills | About me (derived) + "Skills I have" | résumé type key skills (extra emphasis only) |
| Avoid words / skipped companies | Profile rules | résumé type, bot |
Migration copies existing values into the owner; overrides kept only where they differed.

## TitleLink (`title_links`, anonymous)
field, title_a, title_b, keeps, applies, updated_at — no user ids.

## User settings
`follow_up_days` editable (Me → Account).

## Smart boost
- User setting `smart_boost` (bool, default false) + `smart_boost_consented_at`.
- `ai_cache` (helper, model, input_hash, output json, created_at; 7-day expiry; no user ids in the key's input — inputs are PII-stripped).
- Allowance kinds: `boost_titles`, `boost_look`, `boost_answer`, `boost_reword` (per user per day) + app-wide daily budget setting (owner).
- Finding field `ai_note` (short text + nudge; rule score untouched). Suggestions are never stored as accepted until the user taps.
- Config: `nvidia_models` ordered list (primary, fallbacks); model health state (ok / eol / failing, checked daily).

## Navigation (UI contract) — see contracts/navigation.md
