# 070 — Forward your job emails: receiving email for $0

**Question:** how can a free-tier app (Vercel + Render free + Supabase, $0/month) receive email, so a user can forward job emails (or set a forwarding rule) to a private address the app gives them? Today the Inbox needs an IMAP app password, so Outlook and Proton users, and anyone who won't share a mailbox password, are left out.

Checked against each provider's current docs and pricing pages on 2026-12-10. Anything I couldn't confirm is marked **unverified**.

## Recommendation

**Use Cloudflare Email Routing with a catch-all rule that hands every message to a small Email Worker. The Worker POSTs the raw message to `POST /v1/email/inbound` with a shared-secret header.**

- **Cost.** Routing is unlimited on the free plan. The Worker runs on Workers Free, which allows 100k requests a day, far above our volume.
- **Raw message.** The Worker forwards the raw RFC 822 message untouched (`message.raw`), so the backend parses it with Python's `email` package, the same way it parses IMAP mail.
- **Size.** Up to 25 MiB per message at Cloudflare. The app caps at 10 MiB.
- **One rule.** A catch-all rule means every `jobs-<token>@` address works, and the 200-rule cap never matters.
- **Privacy.** No third party stores the user's mail.
- **Auth.** We control both ends: a long random secret in a header, compared in constant time.
- **The one cost is a domain.** Its DNS must be on Cloudflare (nameservers moved there). Cloudflare Registrar sells at cost: a `.com` is about $10.50/yr, and some TLDs are about $4–5/yr. Some free domains (DigitalPlat `.dpdns.org`, `eu.org`) let you point the nameservers at Cloudflare. Whether Cloudflare's free plan accepts those zones today is **unverified**, so try adding the zone before relying on one. An `is-a.dev` subdomain can't be used, because it is already a Cloudflare zone.

**Truly $0, no domain: Resend Receiving, built in as the fallback.** The app already uses Resend for the morning digest. Resend receives mail for any address at your `<id>.resend.app` on the free plan: 3,000/month and 100/day, shared with sending. Its `email.received` webhook carries metadata only and is Svix-signed. The endpoint:

1. Checks the Svix signature, keyed with `INBOUND_SECRET` set to the webhook's `whsec_…` secret.
2. Fetches `GET https://api.resend.com/emails/receiving/{email_id}` with the existing `RESEND_API_KEY`.
3. Downloads `raw.download_url`, capped at 10 MiB. If no raw link is given, it builds the email from the returned text.

There are a few catches:
- The `.resend.app` address is long and Resend-branded.
- Received mail eats into the digest's quota.
- Whether `.resend.app` is meant for production use is **unverified**.

## Options compared

| Option | Free for inbound? | Volume / size | What reaches the webhook | Own domain? | How the webhook is authenticated |
|---|---|---|---|---|---|
| **Cloudflare Email Routing + Email Worker** | Yes. Routing is unlimited; the Worker uses Workers Free | 100k Worker runs/day, 10 ms CPU each, 25 MiB per email | Whatever the Worker sends. Ours sends the raw MIME | Yes, and its DNS must be on Cloudflare (MX, SPF, DKIM added for you) | Ours to choose: `X-Inbound-Secret`, or an HMAC header |
| Mailgun Routes | Yes: Free plan, 100 emails/day, **1 inbound route** (one catch-all route is enough) | Size limit **unverified** | Form fields; raw MIME in `body-mime` when the URL ends in `/mime` | Yes (MX to Mailgun) | HMAC-SHA256 (hex) of `timestamp + token`, keyed with the Webhook Signing Key |
| SendGrid Inbound Parse | **No.** The free plan was retired from May 27, 2025; there is a 60-day trial, then Essentials at $19.95/mo | 30 MB recommended | multipart form; optional raw full MIME | Yes (MX `mx.sendgrid.net`) | ECDSA signature headers and/or OAuth bearer |
| Postmark Inbound | **No** on paper: the Free plan (100 emails/mo) shows Inbound as "–"; the cheapest plan with inbound is Pro at $16.50/mo | **unverified** | JSON (`MailboxHash`), optional `RawEmail` | No: `hash+<token>@inbound.postmarkapp.com` | Basic auth in the webhook URL |
| ImprovMX | Free plan has **no webhooks** (Premium $9/mo) | 500 forwards/day | — | Yes | — |
| Forward Email (forwardemail.net) | Yes: webhooks work on Free, set up through a DNS TXT record | Unlimited; 50 MB | JSON (mailparser) with a `raw` field | Yes (MX + TXT) | Signature (`X-Webhook-Signature`) **on paid plans only**. On Free the webhook URL sits in public DNS unless the TXT record is encrypted, so the secret is weak |
| Resend Receiving | Yes: 3,000/mo, 100/day (sent and received count together) | **unverified** | Metadata webhook (`email.received`); raw via the Receiving API (`raw.download_url`, a signed URL valid about 1 h) | **No:** `<anything>@<id>.resend.app`; a custom domain is optional | Svix: HMAC-SHA256 over `id.timestamp.body` |
| CloudMailin | Yes: 10,000/mo, but **512 KB per message** on Free; custom domains are paid | 512 KB on Free (drops emails with PDFs) | JSON, multipart or raw | No: `…@cloudmailin.net` | Basic auth (official page blocked; **unverified**) |
| Mailjet Parse API | No (paid plans only) | — | JSON | — | — |
| AWS SES inbound | Not free: $0.10 per 1k emails plus storage, no permanent free tier | — | S3/SNS/Lambda, not a direct webhook | Yes | AWS-signed SNS |
| Supabase | No inbound email of its own (the usual pattern is a provider webhook into an Edge Function) | — | — | — | — |

### Cloudflare details that shaped the build

- **Message API.** `message.from` and `message.to` are the envelope, with one run per recipient. `message.raw` is a one-time stream of the full MIME and `message.rawSize` is its size. `message.setReject(reason)` bounces the email.
- **Workers Free limits.** 10 ms of CPU per run; network waits don't count. The Worker never parses MIME: it reads the stream into memory and POSTs it. Parsing happens in Python on our server.
- **Sleeping server.** Render's free server may be asleep, though the keep-alive ping mostly prevents it. The Worker therefore retries three times, waiting 5 s and then 10 s. If every try fails it throws. Whether Cloudflare then answers the sending server with a temporary failure (so it retries later) or a bounce is **unverified**.
- **Rejections.** The Worker rejects (bounces) on 404 (unknown address), 413 (too big), 400 (not an email) and 401 (secrets don't match), so the sender learns about it instead of the email vanishing.

### Sources

- Cloudflare Email Routing: https://developers.cloudflare.com/email-routing/ (pricing https://developers.cloudflare.com/email-service/platform/pricing/; limits https://developers.cloudflare.com/email-routing/limits/; runtime API https://developers.cloudflare.com/email-routing/email-workers/runtime-api/; setup https://developers.cloudflare.com/email-routing/get-started/enable-email-routing/)
- Cloudflare catch-all rules: https://developers.cloudflare.com/api/resources/email_routing/subresources/rules/subresources/catch_alls
- Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- Cloudflare Registrar: https://www.cloudflare.com/products/registrar/
- DigitalPlat free domains: https://github.com/DigitalPlatDev/FreeDomain
- eu.org: https://nic.eu.org/
- is-a.dev: https://docs.is-a.dev/faq/
- Mailgun pricing: https://www.mailgun.com/pricing/
- Mailgun receiving: https://documentation.mailgun.com/docs/mailgun/user-manual/receive-forward-store/receive-http
- Mailgun signing: https://documentation.mailgun.com/docs/mailgun/user-manual/webhooks/securing-webhooks
- SendGrid free plan change: https://www.twilio.com/en-us/changelog/sendgrid-free-plan
- SendGrid Inbound Parse: https://www.twilio.com/docs/sendgrid/for-developers/parsing-email/setting-up-the-inbound-parse-webhook and https://www.twilio.com/docs/sendgrid/for-developers/parsing-email/securing-your-parse-webhooks
- Postmark pricing: https://postmarkapp.com/pricing
- Postmark inbound: https://postmarkapp.com/developer/webhooks/inbound-webhook
- ImprovMX pricing: https://improvmx.com/pricing/
- Forward Email pricing: https://forwardemail.net/en/pricing
- Forward Email webhooks: https://forwardemail.net/en/faq
- Resend pricing: https://resend.com/pricing
- Resend received-email webhook: https://www.resend.com/docs/webhooks/emails/received.md
- Resend retrieve received email: https://resend.com/docs/api-reference/emails/retrieve-received-email.md
- Svix manual verification: https://docs.svix.com/receiving/verifying-payloads/how-manual
- Resend receiving: https://resend.com/docs/dashboard/receiving/introduction
- Resend webhook verification: https://resend.com/docs/dashboard/webhooks/verify-webhooks-requests
- CloudMailin plans: https://www.cloudmailin.com/plans
- Mailjet Parse API: https://dev.mailjet.com/docs/email-api/parse-api/basic-setup
- AWS SES pricing: https://aws.amazon.com/ses/pricing/

## What the app accepts (so the owner can switch providers)

`POST /v1/email/inbound` takes:

- **The raw message** (`message/rfc822`, `text/plain` or `application/octet-stream`). This is the Cloudflare Worker. The recipient comes from `X-Envelope-To`, or else from the message's own `Delivered-To`, `X-Original-To`, `To` or `Cc` headers.
- **JSON with the raw message** in `raw` (Forward Email), `RawEmail` (Postmark) or `body-mime`. Recipients are read from `recipient`, `recipients`, `OriginalRecipient`, `To`, `ToFull` or `envelope.to`.
- **A form** with `body-mime` (Mailgun, URL ending in `/mime`) or `email` (SendGrid raw). Attachments in the form are never read.

It is authenticated by any one of:

- `X-Inbound-Secret`;
- `X-Inbound-Signature: sha256=<hex HMAC of "<timestamp>." + body>` with `X-Inbound-Timestamp`, at most 5 minutes old;
- `Authorization: Bearer <secret>`, or Basic auth whose password is the secret (Postmark or CloudMailin, with the secret in the webhook URL);
- Mailgun's own signature.

Every comparison is constant-time. When `INBOUND_DOMAIN` or `INBOUND_SECRET` is unset, the endpoint answers 404 and the app hides the choice.

## Forwarded mail and how it is unwrapped

A forward by hand wraps the original under a marker. The app reads the original sender, subject, date and text from the block under the marker, so classification and job matching see the employer, not the user. Each format below is tested with invented emails:

| App | Marker | Date written as |
|---|---|---|
| Gmail | `---------- Forwarded message ---------` | `Mon, Dec 1, 2026 at 9:14 AM` |
| Outlook web | `________________________________` then `From: / Sent: / To: / Subject:` | `Monday, December 1, 2026 9:14 AM` |
| Outlook desktop | `-----Original Message-----`, `From: Name [mailto:x]` | as Outlook web |
| Apple Mail | `Begin forwarded message:` | `December 1, 2026 at 9:14:00 AM PST` |
| Yahoo | `----- Forwarded Message -----` | `Monday, December 1, 2026, 09:14:00 AM PST` |
| Proton | `------- Forwarded Message -------` | `On Monday, December 1st, 2026 at 9:14 AM` |
| Thunderbird | `-------- Forwarded Message --------` | RFC 5322 |

Two cases need no unwrapping:

- **Forward as attachment** (`message/rfc822`): the attached email is read.
- **A forwarding rule** resends the original untouched, so it is read as is and known by its Message-ID.

## Also handled

- **Resend's signed webhook** (the no-domain fallback, above): any request carrying `svix-id`, `svix-timestamp` and `svix-signature` is checked as Svix. Each signature is HMAC-SHA256 over `id.timestamp.body` with the base64-decoded `whsec_` key, sent as `v1,<base64>`, and must be at most 5 minutes old. An unknown address or another event type answers 200, so Resend doesn't retry it for days.
- **Gmail and Yahoo confirmation emails** are recognised, and their code shows on the user's forwarding card, so a Gmail forwarding rule can be confirmed without the app keeping any mail. A link shows only when it is exactly Gmail's confirm page (`https://mail-settings.google.com` or `mail.google.com`, path `/mail/vf-…`) from a google.com sender. Any other link, including other google.com sites such as sites/script/`/url` redirects, is dropped and only the code shows. The exact Gmail link host comes from the email format as remembered; it was not confirmed in Google's docs.
- **Forwarded mail never moves a job by itself.** Anyone who knows an address can forge the "original" inside a forward, so every forwarded update waits for the user's OK, whatever the inbox's auto-move setting is.
- **Cheap to refuse.** The user is found from the envelope and headers before the body is parsed. The wrapper search reads at most the first 200 KB, and its line numbers are worked out once.
