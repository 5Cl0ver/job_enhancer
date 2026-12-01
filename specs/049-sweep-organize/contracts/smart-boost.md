# Contract: Smart boost (optional AI)

All routes need the user's app session; each returns `{available: false}` (never an error) when the switch is off, the key/model fails, or a cap is hit.

| Method | Path | In → Out |
|---|---|---|
| GET/PATCH | /v1/me/smart-boost | `{on, consented_at, caps_left}` / `{on: bool}` (turning on records consent) |
| POST | /v1/boost/titles | `{resume_type_id?}` → `{available, titles: [{title, why}], reason}`; `reason` (050 F): "off", "nothing_read", "none_new", "unavailable" |
| POST | /v1/boost/look | Runs by itself after bot scoring, adding `ai_note` to ≤10 top findings. On demand (050 F): `{finding_ids}` → `{available, noted, reason}`; any run (Claude's too), own findings only, ≤5 and ~25 s a press, top first, never long shots; `reason`: "off", "all_noted", "more" (press again), "unavailable" (a cap or a failure) |
| POST | /v1/boost/answer | `{question, choices?, job_id?}` → `{available, draft, why}`; refused (available:false, reason:"private") for self-ID/consent/legal/salary |
| POST | /v1/boost/reword | `{job_id, piece_id}` → `{available, text}`; dropped unless it passes no-new-facts |

Rules: suggestions only (accept is a separate existing action: add title, keep, fix/answer, set piece text for this résumé); inputs PII-stripped; outputs JSON-parsed strictly; per-user daily caps + app budget; cache 7 days; owner health shows model state.
