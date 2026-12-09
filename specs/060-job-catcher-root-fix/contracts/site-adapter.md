# Site adapter contract (extension, internal)

Every system lives in `extension/src/sites/<system>.js` and exports one object. The generic engine imports only the registry; it never mentions a site name.

```text
{
  id: "workday",
  detect(doc, url) -> boolean
  stepIdentity(doc) -> { applicationKey, stepIndex, stepKind }   // same application? which step?
  fields(doc) -> Field[]            // optional; default = generic scan
  writers: { [widget]: (field, value) -> Promise<void> }   // optional overrides, e.g. Workday skills via its own add flow
  settle(doc) -> Promise<void>      // wait-until condition with cap, no fixed sleeps
  verify(field, intended) -> { ok, reason_code, siteMessage? }   // optional; default = generic exact verify
  isNextStep(prev, now) -> boolean  // continue only within same applicationKey
  isSubmitted(doc, url) -> boolean  // drives "move to Applied"
  jobHints(doc, url) -> { title?, company?, reqId? }   // helps job identity
}
```

## Pipeline (one path for every write)

```text
scan → resolve (meaning + profile/learned/deny-list) → plan
     → write (adapter writer or generic) → settle → verify → report (FillRecord + panel lists)
```

Callers that today write on their own — Fix, Point at a box, Claude's `putFixes`, Workday sections, ADP key typing, Workday file drop — submit a **plan** to this pipeline instead.

## Rules
- A box counts as **Filled** only when `verify.ok`.
- Writers may not report success; only verify can.
- Generic `verify`: read back after settle; exact string match after the widget's own normalization (trim; for selects/comboboxes the chosen option's meaning); `aria-invalid="true"`, nearby error text, or empty after blur ⇒ not ok.
