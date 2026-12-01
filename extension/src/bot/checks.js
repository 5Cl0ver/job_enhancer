// Is this page a site's check instead of jobs? (spec 046, FR-012, US4.) PURE:
// reads the document only, so it is tested on saved check pages.
//
// A check is a captcha, a "verify you are human" page, a Cloudflare challenge,
// a sign-in wall or a "too many requests" page. When one shows, the bot stops
// reading that site and asks the user. It never touches the check: this module
// only looks, and nothing in the bot clicks, types or waits it out.
//
// Careful not to call a job a check: a posting may well mention "captcha" or
// "sign in" in its text, so words count only in the page's title and headings,
// or in the body of a short page (a check page has little else on it).

// Widgets and challenge pages, by their own markup.
const WIDGETS = [
  ["cloudflare", "#challenge-form, #challenge-running, #cf-challenge-running, #challenge-stage, .cf-turnstile, script[src*='challenges.cloudflare.com'], iframe[src*='challenges.cloudflare.com']"],
  ["captcha", ".g-recaptcha, .h-captcha, #px-captcha, iframe[src*='recaptcha'], iframe[src*='hcaptcha.com'], iframe[src*='captcha-delivery.com'], iframe[src*='arkoselabs'], iframe[src*='funcaptcha'], [data-hcaptcha-widget-id]"],
];

// Words, read in the title and headings (and a short page's body).
const WORDS = [
  ["cloudflare", /\bjust a moment\b|attention required!? \| cloudflare|checking (?:if the site connection is secure|your browser)|ddos protection by/i],
  ["verify", /verify (?:that )?you(?:'| a)?re (?:a )?human|verify you are (?:a )?human|are you a (?:human|robot)|confirm (?:that )?you(?:'| a)?re (?:a )?human|additional verification required|^(?:one more |a quick )?security check\b|let's (?:do a quick security check|confirm you are human)|unusual (?:traffic|activity)|press (?:&|and) hold/i],
  ["captcha", /\bcaptcha\b/i],
  ["too_many", /too many requests|^rate limit(?:ed)?\b|^(?:error:? )?429(?:$| error| -)|you(?:'| ha)ve been (?:temporarily )?(?:blocked|rate limited)|access (?:to this page )?(?:has been )?denied|request (?:was )?blocked/i],
  ["sign_in", /^(?:sign in|log ?in|join (?:linkedin|now)|sign in to (?:indeed|linkedin|ziprecruiter|continue|see)|welcome back)\b|sign in to (?:view|see) (?:more )?jobs|you(?:'| a)re signed out|join to (?:view|see)|create an account to continue/i],
];

// Sign-in walls by address.
const SIGN_IN_PATHS = /\/(?:authwall|checkpoint|uas\/login|login|signin|sign-in|account\/login|auth)(?:[/?#]|$)/i;
const SIGN_IN_HOSTS = /^(?:secure|login|accounts?)\./i;
// A page with this little text is a check page, not a job page.
const SHORT_PAGE = 1500;

function textOf(el) {
  return (el?.textContent || "").replace(/\s+/g, " ").trim();
}

/**
 * The kind of check this page is, or null when it isn't one.
 * @param {Document} doc
 * @param {string} url
 * @returns {null | {kind: "cloudflare"|"captcha"|"verify"|"too_many"|"sign_in", why: string}}
 */
export function detectCheck(doc, url) {
  if (!doc?.querySelector) return null;
  for (const [kind, selector] of WIDGETS) {
    if (doc.querySelector(selector)) return { kind, why: "widget" };
  }

  let host = "";
  let path = "";
  try {
    const u = new URL(url);
    host = u.hostname;
    path = u.pathname;
  } catch {
    /* not a web address: words only */
  }
  if (SIGN_IN_PATHS.test(path) || (SIGN_IN_HOSTS.test(host) && /\/(?:auth|account)/i.test(path))) {
    return { kind: "sign_in", why: "address" };
  }

  const heads = [doc.title || "", ...[...doc.querySelectorAll("h1, h2, [role='heading']")].slice(0, 12).map(textOf)]
    .map((t) => t.slice(0, 200))
    .filter(Boolean);
  const body = textOf(doc.body);
  const short = body.length <= SHORT_PAGE;
  const places = short ? [...heads, body] : heads;
  for (const [kind, words] of WORDS) {
    if (places.some((t) => words.test(t))) {
      // A sign-in wall has a password or email box; a heading saying
      // "Sign in" on its own (a page's account menu) is not a wall.
      if (kind === "sign_in" && !signInBox(doc)) continue;
      return { kind, why: "words" };
    }
  }
  return null;
}

function signInBox(doc) {
  return !!doc.querySelector("input[type='password'], input[autocomplete='username'], input[type='email'], form[action*='login' i], form[action*='signin' i]");
}

/** How the panel names a check, in the user's words. */
export function checkWords(siteLabel) {
  return `${siteLabel} wants you to confirm it's you — open the tab, do it, then press Continue.`;
}
