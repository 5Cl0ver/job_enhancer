# Hooks Manifest (`frontend/src/hooks/`)

TanStack Query hooks — the **data layer**. Each wraps `lib/api.ts` calls to the
FastAPI `/v1` API and provides caching, loading/error state, and mutations with
optimistic updates where useful.

| File | Exported hooks | Backend endpoint(s) |
|---|---|---|
| `useJobs.ts` | `useJobSearch`, `useJob` | `GET /v1/jobs` |
| `useWrongEmail.ts` | `useWrongEmail` (words for each "Wrong?" choice, and making it: hide at once, one toast with Undo / Show me, send when it closes), `sendWrong` (the calls by the email's status), `useDoneToast` | `/v1/email/events/{id}/dismiss`, `/undo`, `/unlink`, `/link`, `/resolve`, `/apply`, `/put-on` |
| `useJobLinks.ts` | `useLinkOptions`, `useLinkJob`, `useUnlinkJob`, `useLinkEvent` | `/v1/saved-jobs/{id}/link*`, `/v1/email/events/{id}/link*` |
| `useSavedJobs.ts` | `useCollections`, `useCreateCollection`, `useDeleteCollection`, `useSavedJobs`, `useSavedJobId`, `useSaveJob`, `useJobSource` (where a job came from), `useRenameJob`, `useUpdateSavedJob`, `useUnsaveJob` | `/v1/collections`, `/v1/saved-jobs` |
| `useSaveWithUndo.ts` | `useSaveWithUndo` (one Save everywhere: Saving…, "Saved to My Jobs › folder" with Open and Undo, 409 → "Already in My Jobs"), `savedToast`, `savedText` (spec 066) | `/v1/saved-jobs` |
| `useTracker.ts` | `usePipelineStages`, `useKanbanJobs`, `useMoveJobStage`, `useCreateStage`, `useDeleteStage` | `/v1/pipeline-stages` |
| `useSavedSearches.ts` | `useSavedSearches`, `useCreateSavedSearch`, `useDeleteSavedSearch`, `useNewMatches`, `useMarkMatchesSeen` | `/v1/saved-searches` |
| `useAnalytics.ts` | `useAnalyticsSummary` | `GET /v1/analytics/summary` |
| `useAdmin.ts` | `useAdminStats`, `useServiceHealth`, `useAdminUsers`, `useUpdateUserRole`, `useRemoveUser`, `useAllowances`, `useSaveAllowances`, `useFillRules`, `useSaveFillRules`, `useProfileMatcher`, `useSaveProfileMatcher`, `useResetMatcherBreaker` (spec 084) | `/v1/admin/*` |
| `useBugReports.ts` | Bugs & ideas (spec 032): `useBugList` (paged, 100 at a time, for Show more), `useBugDetail`, `useAddBug`, `useUpdateBug`, `useBulkBugs`, `useDeleteBug`, `useAddBugNote`, `useLinkBug`, `useUnlinkBug`, `useMergeBug`, `useSplitBug` (each change refreshes the lists and the Admin badge) | `/v1/admin/bugs*`; part B: `useAddBug` answers with `similar`, `useUploadShot`, `useDeleteShot`, `useShotUrl` (a screenshot fetched once with the sign-in under its own key `["bug-shot", id]`, so inbox refreshes never download it again; its URL freed on unmount) |
| `useAI.ts` | `useResumes`, `useUploadResume`, `useGenerateDocument`, `useJobDocuments`, `useGeneratedDocument`, `useUpdateDocument` | `/v1/ai/*` |
| `useCoverLetters.ts` | `useCoverLetters`, `useSetJobCoverLetter` (spec 031) | `GET /v1/ai/cover-letters`, `PUT /v1/saved-jobs/{id}/cover-letter` |
| `useProfile.ts` | `useProfile` | `GET /v1/users/me` |
| `useAttention.ts` | `useAttention` (counts for the nav badges; refreshed each minute and after any email action) | `GET /v1/attention` |
| `useIsPhone.ts` | `useIsPhone` (screen under 768px) — for places where phone and desktop are different components | — |
| `useJobsParams.ts` | `useJobsParams`: My Jobs' collection and "where from" kept in the address (`?folder=`, `?origin=`) so other pages can link to them | — |
| `useShowMore.ts` | `useShowMore` (draw a long list 30 at a time; loads the next page as its button scrolls into view) | — |
| `useJobCatcher.ts` | `useFillHistory` (spec 060: the last 30 days of fill records, counts only), `useJobCatcherRelease`, `useJobCatcherConnections`, `useDisconnectJobCatcher`, `useConnectStatus`, `useApproveConnect`, `useCancelConnect` (spec 019) | `/v1/extension/*` |
| `useUsage.ts` | `useUsage` (spec 019 part C: what's left of today's free allowances; `on` per kind), `useAiWritingOn` (spec 039: false until known; hides AI-only buttons such as Generate Documents) | `/v1/usage` |
| `useOnboarding.ts` | `useOnboarding(pollMs?)`, `useUpdateOnboarding` (spec 019 part B: Welcome progress and the Getting started ticks) | `/v1/onboarding` |
| `useResumeDetails.ts` | `useResumeDetails`, `useSaveResumeDetails`, `useReadResume`, `useSetJobResume` (spec 020: each résumé's jobs, schools, skills, read without AI; the résumé for one saved job) | `/v1/autofill/resumes/{id}/*`, `PUT /v1/saved-jobs/{id}/resume` |
| `useWorkFollowUps.ts` | `useWorkFollowUps`, `useSaveWorkFollowUp`, `useForgetWorkFollowUp` (spec 085 C: the answers Job Catcher keeps per past job, `GET` / `PUT` / `DELETE /v1/autofill/work-follow-ups`) |
| `useBoost.ts` | Smart boost helpers (spec 049 J): `useBoostOn`, `useBoostTitles`, `useBoostAnswer` (queries only while Smart boost is on), `useBoostReword` (on a tap), `newTitles` | `/v1/boost/titles`, `/v1/boost/answer`, `/v1/boost/reword` |
| `useResumeBuilder.ts` | `useBuildPreview` (keeps the last preview while the next builds), `useApproveBuild`, `pdfBlob`, `moved` (spec 047 B) | `/v1/saved-jobs/{id}/resume/build`, `…/approve` |
| `useSkillInventory.ts` | `useSkillInventory`, `useJobSkills`, `useSetSkill`, `useRemoveSkill`, `LEVEL_LABEL` (spec 047 C) | `/v1/skill-inventory`, `/v1/saved-jobs/{id}/skills` |
| `useLetterBuilder.ts` | `useLetterBlocks`, `useAddLetterBlock`, `useUpdateLetterBlock`, `useRemoveLetterBlock`, `useLetterPreview`, `useApproveLetter`, `pieceName` (spec 047 C) | `/v1/letter-blocks`, `/v1/saved-jobs/{id}/letter/build`, `…/approve` |
| `useResumePieces.ts` | `useResumePieces`, `useReimportPieces`, `useUpdatePiece`, `useRemovePiece` (spec 047 A; mutations put the server's answer in the cache) | `/v1/resume-pieces` |
| `useSkippedSites.ts` | `useSkippedSites`, `useSiteSuggestions`, `useAddSkippedSite` (409 → `NeedsConfirm` with the reason), `useRemoveSkippedSite`; `siteOf` / `onSite` (spec 024) | `/v1/skipped-sites` |
| `useApply.ts` | Apply with Claude (spec 022): `useApplyRun` (live every 3 s while open), `useOpenApply` (banner), `useJobApplyRuns`, `useStartApply` (409 → `BusyError` with the open run's title and company, spec 036), answers / help-done / decision / sent / stop, spec 033: `useAddFix` / `useEditFix` / `useRemoveFix` / `useSendFixes` (fixes that wait on the run), `useContinue` (Page by page), `useSetMode`, facts, master / delete résumé, `usePhoto` (authed blob URL); spec 045 (Apply for me): `useStartAppApply` (409 → `BusyError`), `useFilesOk`, `useStepOk`, `useStepFixes` (with `keep`, Save for next time), `useFinalOk` (`accept_open`) |

| `useAssistant.ts` | Assistant (spec 048 B): `usePending`, `useConfirmAction` / `useDeclineAction`, `useNeedsYou`, `useAskData` (the Ask bar's lists) |
| `useBots.ts` | Job Bots (spec 046 E): bots CRUD, start / stop, `useBotRun` (live every 2.5 s while running), drops, health + Continue, `useRuleChange`, `useOffers`, `useToday`, notify prefs |
| `useWarnBeforeLeave.ts` | Changes typed but not saved (spec 056): the browser asks before a reload or a closed tab throws them away. |

**How this folder connects:** consumed by `routes/*` and `components/*`; every
request flows through `lib/api.ts` (which attaches the Supabase Bearer token).
The `QueryClientProvider` is set up in `src/providers.tsx`.
