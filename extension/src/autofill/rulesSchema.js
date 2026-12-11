// Job Catcher's shared rule map (072 D1): which box on which applicant system
// asks for which profile answer. Data only — never an answer, a regex or
// code. A rule fills through the same path as a box the user taught
// (fingerprint.js matchTaught → taughtDecision → gate), so every guard still
// applies. PURE: unit-tested in test/fill-rules-072.spec.js.
//
// The checks mirror backend/app/services/fill_rules/schema.py (the test
// reads that file and compares the allowed meanings). A map whose schema is
// newer than this Job Catcher knows is ignored, never half-read.

export const SCHEMA = 1;
export const MAX_FIELDS = 2000;
export const MAX_VOTES = 2000;
export const MAX_SYSTEMS = 100;
export const MAX_TEXT = 200;

/** Profile answers a shared rule may point a box at (never a legal, pay, self-ID or health one). */
export const ALLOWED_MEANINGS = new Set([
  "email",
  "phone",
  "phone_country",
  "phone_type",
  "contact_method",
  "first_name",
  "last_name",
  "full_name",
  "middle_name",
  "preferred_name",
  "preferred_last_name",
  "address_line1",
  "address_line2",
  "city",
  "state",
  "postal_code",
  "country",
  "location",
  "linkedin_url",
  "github_url",
  "portfolio_url",
  "school",
  "degree",
  "field_of_study",
  "graduation_year",
  "current_company",
  "current_title",
  "skills",
]);

const RULE_ID = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
const SYSTEM_ID = /^[a-z][a-z0-9_]{0,31}$/;
const HOST = /^[a-z0-9]([a-z0-9-]{0,62}\.)+[a-z]{2,63}$/;
const PATH = /^\/[A-Za-z0-9/_.-]{0,199}$/;
const KIND = /^[a-z_]{1,20}$/;
const WIDGET = /^[a-z_]{1,24}$/;
const VERSION = /^[0-9A-Za-z.-]{1,40}$/;
const SHA = /^[0-9a-f]{64}$/;
const MATCH_TEXT = ["label", "name", "id", "testid", "autocomplete", "aria", "placeholder", "section"];

const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const onlyKeys = (o, allowed) => Object.keys(o).every((k) => allowed.includes(k));
const text = (v) => typeof v === "string" && v.length <= MAX_TEXT;

function systemOk(s) {
  if (!isObj(s) || !onlyKeys(s, ["id", "hosts", "paths"])) return false;
  if (typeof s.id !== "string" || !SYSTEM_ID.test(s.id)) return false;
  if (!Array.isArray(s.hosts) || s.hosts.length < 1 || s.hosts.length > 20) return false;
  if (!s.hosts.every((h) => typeof h === "string" && h.length <= MAX_TEXT && HOST.test(h))) return false;
  const paths = s.paths ?? [];
  return Array.isArray(paths) && paths.length <= 20 && paths.every((p) => typeof p === "string" && PATH.test(p));
}

function matchOk(m) {
  if (!isObj(m) || !onlyKeys(m, [...MATCH_TEXT, "kind"])) return false;
  if (typeof m.kind !== "string" || !KIND.test(m.kind)) return false;
  for (const k of MATCH_TEXT) if (m[k] != null && !text(m[k])) return false;
  return !!(m.label || m.name || m.id || m.testid);
}

function fieldOk(f) {
  if (!isObj(f) || !onlyKeys(f, ["id", "system", "match", "meaning", "override", "widget"])) return false;
  if (typeof f.id !== "string" || !RULE_ID.test(f.id)) return false;
  if (typeof f.system !== "string" || !SYSTEM_ID.test(f.system)) return false;
  if (!matchOk(f.match) || !ALLOWED_MEANINGS.has(f.meaning)) return false;
  if (f.override != null && typeof f.override !== "boolean") return false;
  return f.widget == null || (typeof f.widget === "string" && WIDGET.test(f.widget));
}

function voteOk(v) {
  if (!isObj(v) || !onlyKeys(v, ["system", "label_sha", "options_sha", "kind", "meaning"])) return false;
  if (typeof v.system !== "string" || !SYSTEM_ID.test(v.system)) return false;
  if (typeof v.label_sha !== "string" || !SHA.test(v.label_sha)) return false;
  if (typeof v.options_sha !== "string" || !(v.options_sha === "" || SHA.test(v.options_sha))) return false;
  return typeof v.kind === "string" && KIND.test(v.kind) && ALLOWED_MEANINGS.has(v.meaning);
}

/**
 * Check a map as served. `{ok: true, map}` (a clean copy), else
 * `{ok: false, error}` — with `ignored: true` for a newer schema.
 */
export function validateRuleMap(raw) {
  if (!isObj(raw)) return { ok: false, error: "not a map" };
  if (typeof raw.schema === "number" && raw.schema > SCHEMA) return { ok: false, ignored: true, error: "newer schema" };
  if (raw.schema !== SCHEMA) return { ok: false, error: "schema" };
  if (!onlyKeys(raw, ["schema", "version", "enabled", "systems", "fields", "votes"])) return { ok: false, error: "unknown key" };
  if (typeof raw.version !== "string" || !VERSION.test(raw.version)) return { ok: false, error: "version" };
  if (typeof raw.enabled !== "boolean") return { ok: false, error: "enabled" };
  const { systems, fields } = raw;
  const votes = raw.votes ?? [];
  if (!Array.isArray(systems) || systems.length > MAX_SYSTEMS || !systems.every(systemOk)) return { ok: false, error: "systems" };
  if (!Array.isArray(fields) || fields.length > MAX_FIELDS || !fields.every(fieldOk)) return { ok: false, error: "fields" };
  if (!Array.isArray(votes) || votes.length > MAX_VOTES || !votes.every(voteOk)) return { ok: false, error: "votes" };
  const ids = new Set(systems.map((s) => s.id));
  if (ids.size !== systems.length) return { ok: false, error: "a system twice" };
  if (new Set(fields.map((f) => f.id)).size !== fields.length) return { ok: false, error: "a rule twice" };
  if (!fields.every((f) => ids.has(f.system))) return { ok: false, error: "unknown system" };
  // A vote names one of the map's systems, or "generic" (no known applicant system).
  if (!votes.every((v) => ids.has(v.system) || v.system === "generic")) return { ok: false, error: "a vote's unknown system" };
  return { ok: true, map: JSON.parse(JSON.stringify({ ...raw, votes })) };
}

/** The system of the map an address belongs to (host suffix, then path prefix), or null. */
export function systemFor(url, systems = []) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  return (
    (systems || []).find(
      (s) =>
        (s.hosts || []).some((h) => host === h || host.endsWith(`.${h}`)) &&
        (!(s.paths || []).length || s.paths.some((p) => u.pathname.startsWith(p))),
    ) || null
  );
}

/**
 * This page's rules as taught-box entries (fingerprint.js matchTaught):
 * {id, fingerprint, profile_key, override, rule: true}. None when the map is
 * off, missing, or knows nothing of this site.
 */
export function rulesHere(map, url) {
  if (!map || map.enabled !== true) return [];
  const system = systemFor(url, map.systems);
  if (!system) return [];
  return (map.fields || [])
    .filter((f) => f.system === system.id)
    .map((f) => ({ id: f.id, rule: true, fingerprint: { ...f.match }, profile_key: f.meaning, override: f.override === true }));
}
