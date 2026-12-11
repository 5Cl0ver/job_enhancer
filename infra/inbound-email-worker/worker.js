/**
 * Job Enhancer — inbound email Worker (spec 070).
 *
 * Cloudflare Email Routing hands every email sent to the app's mail domain
 * (a catch-all rule: jobs-<token>@<domain>) to this Worker. It posts the raw
 * message, untouched, to the API, which reads it, finds the user by the token
 * and sorts it onto their jobs. Nothing is kept here.
 *
 * Settings (Worker → Settings → Variables and Secrets):
 *   INBOUND_URL     text    https://<your-render-service>.onrender.com/v1/email/inbound
 *   INBOUND_SECRET  secret  the same long random string as INBOUND_SECRET on Render
 *
 * The Worker does no parsing (the free plan allows 10 ms of CPU per email);
 * waiting on the network doesn't count.
 */
const MAX_BYTES = 10 * 1024 * 1024; // the API's own limit
const TRIES = 3; // the API may be waking up (Render free plan)

export default {
  async email(message, env) {
    if (message.rawSize > MAX_BYTES) {
      message.setReject("This email is too big for Job Enhancer (10 MB at most).");
      return;
    }
    const raw = await new Response(message.raw).arrayBuffer();
    let last = "";
    for (let i = 0; i < TRIES; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 5000 * i));
      let res;
      try {
        res = await fetch(env.INBOUND_URL, {
          method: "POST",
          headers: {
            "Content-Type": "message/rfc822",
            "X-Inbound-Secret": env.INBOUND_SECRET,
            "X-Envelope-To": message.to,
          },
          body: raw,
        });
      } catch (e) {
        last = String(e);
        continue;
      }
      if (res.ok) return;
      if (res.status === 404) {
        message.setReject("No Job Enhancer user has this address. Check it in the app (Me → Email).");
        return;
      }
      if (res.status === 413) {
        message.setReject("This email is too big for Job Enhancer (10 MB at most).");
        return;
      }
      if (res.status === 400 || res.status === 401) {
        // Not an email the API can read, or the secrets don't match: retrying won't help.
        message.setReject(`Job Enhancer could not take this email (${res.status}).`);
        return;
      }
      last = `HTTP ${res.status}`;
    }
    // Still failing (the API is down): fail, so the sending server tries again later.
    throw new Error(`Job Enhancer API unavailable: ${last}`);
  },
};
