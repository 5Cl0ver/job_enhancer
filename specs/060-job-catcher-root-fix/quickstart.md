# Quickstart — how we prove 060 works

The rule: **nothing is called fixed until it's seen working on a real application on the released version.** Tests are the gate to release, not the proof.

## 1. Delivery (Phase A)
1. Owner installs Job Catcher from the unlisted store link (remove the unpacked/zip copy).
2. Release a version bump. Within 24 h: app → Me → Job Catcher shows the install on the new version; `ExtensionInstallVersion` has both rows.
3. Set `min_fill_version` above the installed version on a test account → panel shows "Update Job Catcher", Fill is disabled.

## 2. Measurement (Phase A)
1. Do one real application (any site). App → Job Catcher → Fill history shows it: system, steps, counts.
2. Change one box Job Catcher filled → the record shows 1 "changed by you".
3. Inspect the stored record: no values, labels or names (automated test also asserts this).

## 3. Verify + one pipeline (Phase B)
- `cd extension && npm test` — unit tests for verify (re-formatting site, invalid site, cleared-after-blur).
- `npm run replay` — full-flow replay bank (private recordings, site scripts running): **0 wrong**, fill rate ≥ previous release. Release is blocked otherwise.
- Grep gate: `rg -i "workday|adp|dayforce|greenhouse|icims|lever" extension/src/autofill` returns nothing (site names only in `src/sites/`).

## 4. Real-use acceptance (after every release)
1. Owner (on the store version) does **one real application**.
2. Claude reads `fill_history` → reports filled-verified %, wrong (from "changed by you" + owner's word), left-for-you reasons.
3. Only then: matching bug reports move to "Confirmed working"; next batch may start.

## 5. Done for 060
Owner's 10 real applications on current versions: 0 wrong, ≥85% of answerable boxes verified, repeat-report rate < 10% over 30 days.
