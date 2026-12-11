# Turn on "Forward your job emails" (spec 070)

The feature is built and switched **off**. It stays off (the endpoint returns 404 and the app hides the choice) until `INBOUND_DOMAIN` and `INBOUND_SECRET` are both set on Render. The reasons behind this setup are in [research.md](research.md).

## Recommended: Cloudflare Email Routing + Email Worker (~$5–11/year for a domain, $0/month)

1. **Get a domain on Cloudflare.**
   - The easiest way is Cloudflare dashboard → Domain Registration → Register. It sells at cost: a `.com` is about $10.50/yr, and some TLDs are about $5/yr. A domain bought there is already on Cloudflare DNS.
   - If you already own a domain elsewhere, add it to Cloudflare (Add a domain → Free plan) and change its nameservers at your registrar to the two Cloudflare gives you. Email Routing needs the whole domain's DNS on Cloudflare.
   - Use a domain (or subdomain) that has **no other email** on it. Onboarding fails if other MX records exist.
2. **Turn on Email Routing.**
   - Cloudflare dashboard → your domain → Email → Email Routing → Get started / Onboard domain.
   - Let it add the DNS records it offers: three **MX** records (`route1/2/3.mx.cloudflare.net`), an **SPF** TXT record and a **DKIM** TXT record.
   - Wait until it says the records are configured.
3. **Make a secret.** Run this once and keep the output somewhere safe (it never goes in the repo):
   `python -c "import secrets; print(secrets.token_urlsafe(48))"`
4. **Create the Email Worker.**
   1. Email Routing → Email Workers → Create.
   2. Name it `job-enhancer-inbound`, replace its code with [`infra/inbound-email-worker/worker.js`](../../infra/inbound-email-worker/worker.js), and Deploy.
   3. In the Worker → Settings → Variables and Secrets, add:
      - `INBOUND_URL` (Text): `https://<your-render-service>.onrender.com/v1/email/inbound`
      - `INBOUND_SECRET` (Secret): the string from step 3.

   You can deploy from the command line instead, using `infra/inbound-email-worker/wrangler.toml`:
   `npx wrangler deploy`, then `npx wrangler secret put INBOUND_SECRET`.
5. **Route all mail to it.** Email Routing → Routing rules → **Catch-all address** → Edit:
   - Action: **Send to a Worker**
   - Destination: `job-enhancer-inbound`
   - Then Save, and switch the catch-all **on**.

   One rule covers every user's `jobs-…@` address.
6. **Set two env vars on Render.** Render → job-enhancer-api → Environment:
   - `INBOUND_DOMAIN` = your domain, e.g. `in.example.com` (exactly what's after the `@`)
   - `INBOUND_SECRET` = the same string as in step 3

   Save; Render redeploys. The migration `e070f0a1b2c3` runs on deploy like the others.
7. **Test with one email.**
   1. In the app, open Me → Email. The picker now starts with **Forward your job emails**. Press it, then **Get my address**, then **Copy**.
   2. Forward any job email (a rejection or interview email works best) to that address from your own mail.
   3. Within a minute, Me → Email shows **Last email received: Today, …**, and the Inbox lists it under **Your email checks → Forwarded**.
   4. If nothing arrives, check these in order:
      - Cloudflare → Email Routing → Activity log: was the email received and handed to the Worker?
      - Worker → Logs: did the POST fail? A 401 means the two secrets differ; a 404 means `INBOUND_DOMAIN` doesn't match or the address was replaced.
      - Render logs: look for `inbound email: …`.

## $0 with no domain at all: Resend Receiving (fallback)

Use this only if you won't buy a domain. The address is long (`jobs-…@<id>.resend.app`), and received mail counts toward the free 3,000/month and 100/day that the morning digest also uses.

1. In Resend, go to Emails → **Receiving** and note your receiving subdomain (`<id>.resend.app`).
2. Go to Resend → Webhooks → Add endpoint:
   - URL: `https://<your-render-service>.onrender.com/v1/email/inbound`
   - Event: **email.received**

   Copy its **signing secret** (`whsec_…`).
3. On Render, set:
   - `INBOUND_DOMAIN` = `<id>.resend.app`
   - `INBOUND_SECRET` = the `whsec_…` secret
   - `RESEND_API_KEY` = a Resend API key with access to received email (the digest's key works if it has full access).
4. Test as in step 7 above.

## To turn it off again

Clear `INBOUND_DOMAIN` (or `INBOUND_SECRET`) on Render. The endpoint returns 404 and the choice disappears from the app. Updates already found stay in users' Inboxes.

Note for the PR: other migrations land in parallel. If `alembic heads` shows two heads after merging, re-point `down_revision` in `backend/alembic/versions/e070f0a1b2c3_forward_inbox.py` at the newest head.
