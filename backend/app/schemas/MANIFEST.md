# Schemas Manifest (`backend/app/schemas/`)

Pydantic v2 request/response models — the API's typed **contract** (validation +
serialization). `model_config = {"from_attributes": True}` lets response schemas
read directly from ORM objects.

| File | Key schemas |
|---|---|
| `user.py` | `UserProfile`, `UserUpdate` |
| `profile.py` | The career profile (spec 083): `ProfileView`, `FieldView` / `FieldDetail`, `AnswerOut`, `HistoryOut`, `WordingOut`, `Hit`, `AnswerIn`, `ResolveIn` / `ResolveOut` (spec 084: `QuestionIn` gains `kind` (`ScanKind`, optional: none means a select when choices came, else text), `attrs` (`AttrsIn`, unknown keys dropped) and `system`; `ResolveIn` gains `company`, `saved_job_id`, `company_key`, `ai`; `MatchOut` gains `score`, `decision`, `transform`, `runner_up`, `ai`; `ResolveOut` gains `ai`, `data_version`), `NeedsLookItem`, `WordingIn` (spec 084: `linked_by`), `FormAnswersIn` / `FormAnswersOut` (spec 084), `ShadowIn` / `ShadowBoxIn` (spec 084: a shadow report, `extra="forbid"`, every string a short id, `agree` a strict bool, at most 1,000 boxes read), `CustomFieldIn` / `Out`, `ImportSummary` |
| `job.py` | `JobListingSchema`, `PaginatedMeta`, `JobSearchResponse` |
| `collection.py` | `CollectionCreate`, `CollectionUpdate`, `CollectionSchema` |
| `job_link.py` | `JobOption`, `LinkJobRequest`, `LinkEventRequest`, `LinkResult`, `LinkUndo` (what Undo needs to put a link back) |
| `saved_job.py` | `SavedJobCreate`, `SavedJobUpdate`, `SavedJobSchema` (nested `job_listing`), `JobCoverLetterIn` (spec 031) |
| `pipeline_stage.py` | `PipelineStageCreate`, `PipelineStageUpdate`, `PipelineStageSchema` |
| `saved_search.py` | `SavedSearchCreate`, `SavedSearchSchema`, new-matches feed shapes |
| `resume.py` | `ResumeSchema`, `GeneratedDocumentCreate/Update/Schema` |
| `scout.py` | `TrackCreate`, `TrackUpdate`, `TrackOut`, `SkipRules` (Claude Scout resume types; lists trimmed and de-duplicated); `MissionCreate/Update/Out`, `RunOut`, `FindingOut`, `CaptureIn` (description ≥ 200 chars) |
| `resume_block.py` | `ResumePieceOut`, `ResumePiecesOut` (`master`, `stale`, `pieces`), `ResumePiecePatch` (`text`, `tags`, `default_on`, `move`) (spec 047 A) |
| `skipped_site.py` | `SkippedSiteCreate` (`site`, `confirm`), `SkippedSiteOut`, `SkippedSiteAdded` (`already`), `SiteSuggestion` (spec 024) |
| `bug_reports.py` | Bugs & ideas (spec 032): `BugCreate`, `BugPatch` (`checked` = Looks fixed), `BugBulk`, `BugNoteIn`, `BugLinkIn`, `BugMergeIn`, `BugContext`; unknown sections, severities and statuses are a 422 |
| `onboarding.py` | `OnboardingOut` (welcome, checklist items with done/required, counts), `OnboardingPatch` |

**How this folder connects:** imported by `api/v1/*` routers as request bodies
and `response_model`s; populated from `models/*` ORM objects. The generated
OpenAPI (`specs/.../contracts/openapi.yml`) is derived from these + used to
generate the frontend's TS types.
