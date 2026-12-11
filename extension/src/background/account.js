// Is Job Catcher on the same account as the app in this browser (069 C)?
//
// The tester's Job Catcher was signed in to an older account than the app,
// and nothing said so: the app showed "Connected" while its own account had
// no Job Catcher, and Fill would have used the other account's résumé and
// jobs. Now the app, each time it asks which Job Catcher is here, says which
// account it is signed in to, as a tag (a hash of its email, never the email
// itself), and Job Catcher compares it with its own:
// - the app shows "Job Catcher is signed in as another account" with Switch;
// - the panel shows the same, with Switch (the usual Connect, to the app's
//   account).
// The tag is never sent anywhere else, and only the app's own address can
// give or ask for it (onMessageExternal's fromApp).

/** The account's tag: SHA-256 of its email, lowercased and trimmed (hex). "" without an email. */
export async function accountTag(email) {
  const e = String(email || "").trim().toLowerCase();
  if (!e) return "";
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(e));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A tag the app may send: 64 hex characters (anything else is ignored). */
export const isTag = (t) => typeof t === "string" && /^[0-9a-f]{64}$/.test(t);

/** Both known, and not the same account. Unknown either side is never "another account". */
export function accountsDiffer(mine, app) {
  return isTag(mine) && isTag(app) && mine !== app;
}

/** What Job Catcher tells the app: "same", "other", or "none" (not signed in). */
export function accountAnswer(mine, app) {
  if (!isTag(mine)) return "none";
  return accountsDiffer(mine, app) ? "other" : "same";
}
