// Where the bot may go (spec 046 C). PURE. The bot only ever loads https
// pages on the board's own hosts (the site or a subdomain of it): a search
// address, a results row, a next-page link that points anywhere else is
// dropped, whoever sent it.

export const SITE_HOSTS = {
  indeed: ["indeed.com"],
  ziprecruiter: ["ziprecruiter.com"],
  linkedin: ["linkedin.com"],
};

const LOCAL = /^(?:localhost|127\.0\.0\.1)$/;

/**
 * May the bot load `url` for `site`?
 * @param {string} site
 * @param {string} url
 * @param {{local?: boolean}} [opts]  `local`: the browser tests' lab pages on
 *   this computer (http://localhost, 127.0.0.1) count too. Only the tests'
 *   copy passes it; a user's Job Catcher never does.
 */
export function onSite(site, url, { local = false } = {}) {
  const hosts = SITE_HOSTS[site];
  if (!hosts) return false;
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (local && u.protocol === "http:" && LOCAL.test(u.hostname)) return true;
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  return hosts.some((h) => host === h || host.endsWith(`.${h}`));
}

/** Is this page one of the lab's (so its own links may count as local)? */
export function isLocal(url) {
  try {
    const u = new URL(url);
    return u.protocol === "http:" && LOCAL.test(u.hostname);
  } catch {
    return false;
  }
}
