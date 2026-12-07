// Turn API error responses into short, human-readable messages. FastAPI
// validation errors (422) arrive as {"detail":[{loc, msg, type}, …]} — raw JSON
// in a toast is useless to the user ("{"detail":[{"type":"int_from…"). Pure, so
// it's unit-tested.

/**
 * @param {number} status  HTTP status code
 * @param {string} text    raw response body (may be JSON or anything)
 * @returns {string} short human-readable error
 */
export function friendlyApiError(status, text) {
  if (status === 429) return limitMessage(text);
  try {
    const d = JSON.parse(text);
    if (typeof d.detail === "string") return d.detail;
    if (Array.isArray(d.detail)) {
      const parts = d.detail
        .map((e) => {
          const field = (e.loc || []).filter((p) => p !== "body").join(".");
          return field && e.msg ? `${field}: ${e.msg}` : e.msg || "";
        })
        .filter(Boolean);
      if (parts.length) return parts.join("; ").slice(0, 140);
    }
  } catch {
    /* not JSON — fall through */
  }
  return (text || "").slice(0, 140) || `Request failed (${status})`;
}

/**
 * A limit reached (429), in plain words (spec 055): the server's own words,
 * and when it says when the next try fits (`retry_at`), that time in the
 * person's own clock ("… Try again at 4:30 PM."). A bare limiter answer
 * ({"error": "Rate limit exceeded: 10 per 1 hour"}) is never shown as is.
 * @param {string} text  raw response body
 * @param {Intl.DateTimeFormatOptions & {locale?: string}} [opts]  for tests: a fixed locale / zone
 */
export function limitMessage(text, opts = {}) {
  let d = null;
  try {
    d = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  const said = typeof d?.detail === "string" && d.detail.trim() ? d.detail.trim() : "";
  const at = typeof d?.retry_at === "string" ? new Date(d.retry_at) : null;
  if (at && !Number.isNaN(at.getTime())) {
    const { locale, ...fmt } = opts;
    const time = at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", ...fmt });
    return `${said || "You've reached the limit for now."} Try again at ${time}.`;
  }
  return said || "Too many tries for now. Wait a minute, then try again.";
}
