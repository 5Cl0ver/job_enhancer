// Saved-page shapes of the checks boards show (spec 046 C, US4), trimmed to
// what makes each one a check. Invented text around them; no real page's
// scripts or keys.
export const CHECK_PAGES = {
  cloudflare: {
    url: "https://www.ziprecruiter.com/jobs-search?search=help+desk",
    html: `<!doctype html><html><head><title>Just a moment...</title></head><body>
      <div class="main-wrapper"><h1>www.ziprecruiter.com</h1>
      <h2 id="challenge-running">Checking if the site connection is secure</h2>
      <div id="challenge-stage"></div>
      <form id="challenge-form" action="/jobs-search?__cf_chl_f_tk=x" method="POST"></form></div></body></html>`,
    kind: "cloudflare",
  },
  turnstile: {
    url: "https://www.indeed.com/jobs?q=help+desk",
    html: `<!doctype html><html><head><title>Security Check - Indeed.com</title></head><body>
      <h1>Additional Verification Required</h1>
      <div class="cf-turnstile" data-sitekey="0x0000000000000000000000"></div></body></html>`,
    kind: "cloudflare",
  },
  hcaptcha: {
    url: "https://www.indeed.com/jobs?q=help+desk",
    html: `<!doctype html><html><head><title>hCaptcha solve page</title></head><body>
      <h1>Please verify you are a human</h1>
      <div class="h-captcha" data-sitekey="00000000-0000-0000-0000-000000000000"></div></body></html>`,
    kind: "captcha",
  },
  // 050: a challenge shown on top of an ordinary-looking page (long text, no
  // check words) is still a check: the widget itself shows.
  shownWidgetOnLongPage: {
    url: "https://www.indeed.com/jobs?q=help+desk",
    html: `<!doctype html><html><head><title>Help Desk Jobs | Indeed</title></head><body>
      <div class="cf-turnstile" data-sitekey="0x0000000000000000000000" style="width: 300px; height: 65px"></div>
      <ul><li>${"Help Desk Technician · Quillfeather Supply ".repeat(60)}</li></ul></body></html>`,
    kind: "cloudflare",
  },
  verifyWords: {
    url: "https://www.indeed.com/jobs?q=help+desk",
    html: `<!doctype html><html><head><title>Indeed</title></head><body>
      <h2>Let's confirm you are human</h2><p>Complete the security check before continuing.</p></body></html>`,
    kind: "verify",
  },
  tooMany: {
    url: "https://www.ziprecruiter.com/jobs-search?search=help+desk",
    html: `<!doctype html><html><head><title>429 Too Many Requests</title></head><body>
      <h1>Too Many Requests</h1><p>Please try again later.</p></body></html>`,
    kind: "too_many",
  },
  linkedinAuthwall: {
    url: "https://www.linkedin.com/authwall?trk=bf&sessionRedirect=x",
    html: `<!doctype html><html><head><title>Sign Up | LinkedIn</title></head><body>
      <h1>Join LinkedIn</h1><form><input type="email" /><input type="password" /></form></body></html>`,
    kind: "sign_in",
  },
  signInWall: {
    url: "https://www.ziprecruiter.com/jobs-search?search=help+desk",
    html: `<!doctype html><html><head><title>ZipRecruiter</title></head><body>
      <h1>Sign in to see more jobs</h1><form action="/login"><input type="email" /><input type="password" /></form></body></html>`,
    kind: "sign_in",
  },
};

/** Pages that look a bit like checks but aren't (no false "Needs you"). */
export const NOT_CHECKS = {
  postingMentionsCaptcha: {
    url: "https://www.indeed.com/viewjob?jk=a1b2c3d4e5f60009",
    html: `<!doctype html><html><head><title>Fraud Analyst - Larkspur Dental Group - Fernwick, OR | Indeed</title></head><body>
      <h1>Fraud Analyst</h1><div id="jobDescriptionText"><p>${"Review account sign-ins, tune our captcha and verify customers are human when the rate limit trips. ".repeat(30)}</p></div></body></html>`,
  },
  resultsWithSignInLink: {
    url: "https://www.indeed.com/jobs?q=help+desk",
    html: `<!doctype html><html><head><title>Help Desk Jobs | Indeed</title></head><body>
      <header><a href="/account/login">Sign in</a></header>
      <h1>429 help desk jobs in Harborview, OR</h1><ul><li>${"Help Desk Technician · Quillfeather Supply ".repeat(60)}</li></ul></body></html>`,
  },
  // 050: board pages load Cloudflare's script, or keep an invisible widget, on
  // ordinary results. Only a challenge the user can see is a check.
  resultsWithChallengeScript: {
    url: "https://www.indeed.com/jobs?q=help+desk",
    html: `<!doctype html><html><head><title>Help Desk Jobs | Indeed</title>
      <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async></script></head><body>
      <h1>212 help desk jobs in Harborview, OR</h1><ul><li>${"Help Desk Technician · Quillfeather Supply ".repeat(60)}</li></ul></body></html>`,
  },
  resultsWithHiddenWidget: {
    url: "https://www.ziprecruiter.com/jobs-search?search=help+desk",
    html: `<!doctype html><html><head><title>Help Desk Jobs | ZipRecruiter</title></head><body>
      <div style="display: none"><div class="cf-turnstile" data-sitekey="0x0000000000000000000000"></div></div>
      <div class="g-recaptcha" hidden></div>
      <h1>Help desk jobs near Fernwick</h1><ul><li>${"Desktop Support Technician · Larkspur Dental Group ".repeat(60)}</li></ul></body></html>`,
  },
  airportSecurity: {
    url: "https://www.ziprecruiter.com/c/Fernwick-Air/Job/Security-Checkpoint-Officer",
    html: `<!doctype html><html><head><title>Security Checkpoint Officer</title></head><body>
      <h1>Security Checkpoint Officer</h1><p>${"Screen travelers at the Fernwick airport checkpoint. ".repeat(40)}</p></body></html>`,
  },
};
