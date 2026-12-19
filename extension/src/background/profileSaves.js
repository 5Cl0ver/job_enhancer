// Spec 084 (contracts/extension-messages.md section 3.4, api.md section 4):
// the three calls the answer queue sends the career profile's saves with.
// PURE (no chrome.* of its own: fetch and the token are handed in):
// unit-tested in test/profile-queue-084.spec.js.
//
// Each answers as the queue reads it: `{ok: true}` taken; `{refused: true}`
// the app will never take it (a secret, junk, a value that isn't one, a
// field it doesn't know, a field never kept: dropped, never retried);
// `{error}` not now (signed out, offline, the server asleep or busy: it
// waits for the next try).

/** 4xx answers that mean "not now", never "never". */
const NOT_NOW = new Set([401, 403, 408, 409, 425, 429]);

/** How the queue reads a reply. A wording the server keeps out (NEGATED_WORDING) is done: it is matched by its rule each time. */
export async function verdictOf(res) {
  if (!res) return { error: "unreachable" };
  if (res.ok) return { ok: true };
  if (res.status === 422) {
    const body = await res.json().catch(() => null);
    const code = body?.code || body?.detail?.code || "";
    if (code === "NEGATED_WORDING") return { ok: true };
    return { refused: true, code: typeof code === "string" ? code : "" };
  }
  if (res.status >= 400 && res.status < 500 && !NOT_NOW.has(res.status)) return { refused: true };
  return { error: `status ${res.status}` };
}

/**
 * @param {{api: string, token: () => Promise<string|null>, fetch: (url: string, opts?: object) => Promise<Response>, onSaved?: () => void}} deps
 *   `onSaved`: an answer reached the app (090 FR-106: answer once asks again).
 */
export function createProfileSaves({ api, token, fetch, onSaved = () => {} }) {
  async function send(method, path, body) {
    const t = await token();
    if (!t) return { error: "NOT_SIGNED_IN" };
    const res = await fetch(`${api}${path}`, {
      method,
      headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    const verdict = await verdictOf(res);
    if (verdict.ok) {
      try {
        onSaved();
      } catch {
        // never stops a save
      }
    }
    return { res, verdict };
  }

  return {
    /** PUT /v1/profile/fields/{key}: a named field's answer, with the box's wording. */
    async field(fieldKey, body) {
      const out = await send("PUT", `/v1/profile/fields/${encodeURIComponent(fieldKey)}`, body);
      return out.verdict || out;
    },
    /** POST /v1/profile/wordings: link a kept fill's wording (`linked_by` rule, ai or you). */
    async wording(body) {
      const out = await send("POST", "/v1/profile/wordings", body);
      return out.verdict || out;
    },
    /** POST /v1/profile/form-answers: new questions, at most 50; each item answered on its own. */
    async forms(body) {
      const out = await send("POST", "/v1/profile/form-answers", body);
      if (!out.verdict) return out;
      if (out.verdict.refused) return { results: body.items.map((_, n) => ({ n, error: out.verdict.code || "REFUSED" })) };
      if (!out.verdict.ok) return { error: out.verdict.error };
      const got = await out.res.json().catch(() => null);
      return Array.isArray(got?.results) ? { results: got.results } : { error: "bad reply" };
    },
  };
}
