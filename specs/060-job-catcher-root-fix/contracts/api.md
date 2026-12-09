# API contracts — 060 (all under `/v1`, Bearer auth)

## POST /extension/fill-records
Body: `{ install_id, version, saved_job_id?, job_confidence, system, host, step_index, step_kind, trigger, duration_ms, boxes: [ { meaning, widget, source, outcome, reason_code } ] }`
- Rejects any extra field (Pydantic `extra="forbid"`) so values can't be smuggled in.
- `boxes` ≤ 300; strings are enum or ≤ 64 chars.
- 201 `{ id }`. Idempotent on `(install_id, client_record_id)`.

## PATCH /extension/fill-records/{id}/boxes
For late `changed_by_user` updates: `[ { index, outcome: "changed_by_user" } ]`.

## GET /extension/fill-records?since=&system=&version=
User's own records + per-system rates. Powers in-app "Fill history" and the MCP tool.

## GET /extension/status (extend existing version endpoint)
`{ latest, min_fill_version, store_url }`. Extension refuses Fill when `version < min_fill_version`.

## POST /extension/check-in (extend)
Also writes `ExtensionInstallVersion` when the version is new for that install.

## Bug reports (extend)
- `POST /bug-reports/{id}/confirm-live { fill_record_id }` — owner or Claude, only if the record's version ≥ the report's `fixed_in` version.
- Server sets `came_back_of` when a new report's `symptom_key` matches a fixed/confirmed one.

## MCP (job_enhancer)
- `fill_history(since?, system?)` — read-only summary for Claude.
