// The questions Use AI never answers (spec 090 FR-205, FR-206): Job
// Catcher's copy of the app's `services/ai_never.py`, phrase for phrase. The
// shared fixture `specs/090-grok-097/ai-refuse-cases.json` runs on both
// sides (test/ai-never-090.spec.js and backend tests/test_090_use_ai.py).
// PURE (no chrome.*).

/** @type {Array<[string, RegExp]>} */
const TOPICS = [
  [
    "secret",
    /social security|social insurance|\bssn\b|\bsin number\b|passport|licen[cs]e (?:number|no\b)|account number|\brouting\b|access code|password|passcode|\bpin\b|\btax id\b|\btin\b|national id|\bid number\b|identification number|verification code|one[- ]time code|security code|\botp\b|credit card|card number|\bcvv\b|\biban\b|sort code/i,
  ],
  [
    "pay",
    /salar(?:y|ies)|compensation|\bpay\b|\bpaid\b|\bwages?\b|hourly rate|\bpay rate|day rate|\brate (?:of pay|expectations?)\b|\bbonus(?:es)?\b|\bequity\b|stock options|\bote\b|\bctc\b|[$€£¥₹]|\bwhat range\b|\brange (?:are|do) you\b|\b(?:minimum|expected|desired|target) (?:annual|hourly|base)\b|\bbase (?:salary|pay)\b|remuneration|\bincome\b/i,
  ],
  [
    "work_rights",
    /authori[sz](?:ed|ation) to work|work authori[sz]ation|\bauthori[sz]ed\b[^?.]{0,30}\bwork\b|\bvisa\b|sponsor|citizen|green card|right to (?:work|live)|\beligib\w* to work|work permit|permanent resid|immigration|\bh-?1-?b\b|\bopt\b|\bcpt\b|\bead\b|\bitar\b|u\.?s\.? person/i,
  ],
  [
    "background",
    /clearance|convict|felon|criminal|background (?:check|screen)|drug (?:test|screen)|\barrest|misdemeanou?r|pending charges|\bcharges\b|probation|parole|incarcerat/i,
  ],
  ["age", /date of birth|\bdob\b|\bbirth|how old|\bage\b|\b(?:18|21)\b[^?.]{0,20}\b(?:years|older|over|age)\b|\b(?:at least|over|under) (?:18|21)\b/i],
  [
    "self_id",
    /gender|\bsex\b|\brace\b|racial|ethnic|hispanic|latin[oax]\b|veteran|disab|sexual orientation|pronoun|transgender|lgbt|religio|marital|military|armed forces|self[- ]identif/i,
  ],
  ["health", /medical|accommodat|vaccin|pregnan|medication|essential functions|\bsmok|tobacco|health (?:condition|issue|problem)|\billness|\binjur/i],
  [
    "signature",
    /signature|\be-?sign(?:ature|ed)?\b|\binitials?\b|\bi (?:hereby )?(?:certify|affirm|attest|declare)\b|today'?s date|current date|full legal name|true (?:and|,) (?:correct|complete|accurate)/i,
  ],
  [
    "acknowledgement",
    /\bi (?:agree|accept|acknowledge|confirm|consent|understand|have read)\b|terms and conditions|terms of (?:use|service)|privacy (?:notice|policy)|\bconsent\b|double[- ]check|\bconfirm (?:that )?(?:the|all|this|above)\b|\b(?:is|are) (?:accurate|correct|true)\b|text (?:you|messages?)|\bsms\b|\bopt[- ](?:in|out)\b/i,
  ],
  [
    "how_heard",
    /how did you (?:hear|find|learn|come across)|\bhear(?:d)? (?:about|of)\b|where did you (?:hear|find|see|learn)|referral source|\bwho referred\b|\breferred you\b|\breferr(?:er|al)(?:'s)? name\b|employee who referred|\bsource of (?:application|referral)\b/i,
  ],
  ["private", /\brelated to (?:any|an?|one of)\b|\brelatives?\b|family members?\b|\bspouse\b|\bchildren\b|\bdependents?\b/i],
];

/** The topic Use AI never answers that these words ask about, or null. */
export function aiNeverTopic(text) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  for (const [name, re] of TOPICS) if (re.test(t)) return name;
  return null;
}
