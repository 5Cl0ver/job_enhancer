// Shared meaning votes (072 D4): "on this applicant system, the question
// whose words hash to THIS (with choices that hash to THAT) asks for the
// profile's github_url". PURE (Web Crypto only): unit-tested in
// test/votes-072.spec.js.
//
// SECURITY: a vote is hashes and ids ONLY — sha256 of the normalized
// question, sha256 of its sorted normalized choices (or ""), the box's kind,
// a profile key from the rule map's allowlist, ±1. The question's words, its
// choices and the answer never leave the browser. A meaning outside the
// allowlist (work authorization, sponsorship, pay, self-ID, health…) or
// "custom" makes no vote at all.
import { isPlaceholderOption, normalizeQuestion } from "./classify/answers.js";
import { ALLOWED_MEANINGS } from "./rulesSchema.js";

const SYSTEM = /^[a-z][a-z0-9_]{0,31}$/;
const KIND = /^[a-z_]{1,20}$/;

/** sha256 of a text, as 64 hex characters. */
export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The question as hashed: Job Catcher's own normal form. */
export const labelText = (question) => normalizeQuestion(question || "");

/** The choices as hashed: real ones only, normalized, sorted, one per line; "" for none. */
export function optionsText(options = []) {
  const labels = (options || [])
    .map((o) => (typeof o === "string" ? o : o?.label))
    .filter((l) => l && !isPlaceholderOption(l))
    .map((l) => normalizeQuestion(l))
    .filter(Boolean);
  return [...new Set(labels)].sort().join("\n");
}

/** A question's two hashes. */
export async function questionHashes(question, options) {
  const opts = optionsText(options);
  return { label_sha: await sha256Hex(labelText(question)), options_sha: opts ? await sha256Hex(opts) : "" };
}

/**
 * One vote, or null when it may not be made.
 * @param {{question: string, options?: Array, kind: string, meaning: string, polarity: number}} c
 * @param {string} system the applicant system's short id (fillRecord.js systemOf)
 */
export async function buildVote(c, system) {
  if (!c || !ALLOWED_MEANINGS.has(c.meaning)) return null;
  if (c.polarity !== 1 && c.polarity !== -1) return null;
  if (!SYSTEM.test(String(system || "")) || !KIND.test(String(c.kind || ""))) return null;
  if (labelText(c.question).length < 3) return null;
  const { label_sha, options_sha } = await questionHashes(c.question, c.options);
  return { system, label_sha, options_sha, kind: c.kind, meaning: c.meaning, polarity: c.polarity };
}

/** Votes for a page's candidates: one per question and meaning (a no wins over a yes). */
export async function buildVotes(cands, system) {
  const out = new Map();
  for (const c of cands || []) {
    const v = await buildVote(c, system);
    if (!v) continue;
    const k = `${v.label_sha}:${v.options_sha}:${v.meaning}`;
    if (!out.has(k) || v.polarity < 0) out.set(k, v);
  }
  return [...out.values()];
}

/** The promoted vote for a box on this system (the map's `votes`), or null. */
export async function voteFor(field, votes, system) {
  const here = (votes || []).filter((v) => v.system === system && v.kind === field.kind);
  if (!here.length) return null;
  const { label_sha, options_sha } = await questionHashes(field.question, field.options);
  return here.find((v) => v.label_sha === label_sha && v.options_sha === options_sha) || null;
}
