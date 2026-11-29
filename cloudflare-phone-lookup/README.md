# Private phone lookup

This Worker stores only an HMAC-SHA-256 of an E.164 phone number and the
Firebase UID that opted into phone discovery. It never stores or returns a
phone number. Requests require a valid Firebase Authentication ID token and an
allowed browser origin. Exact searches are rate limited by Firebase UID and
Cloudflare client IP.

The Worker and D1 are intended for Cloudflare's Free plan. Free quotas are
finite; requests are rejected once platform limits are reached. Do not upgrade
the Cloudflare account without the account owner's approval.

## One-time setup

From this directory, create a D1 database and execute the schema:

```powershell
npx wrangler d1 create lumesys-phone-lookup
npx wrangler d1 execute lumesys-phone-lookup --remote --file=.\schema.sql
```

Copy the database ID from the first command into `wrangler.toml`, then set a
random secret of at least 32 characters and deploy:

```powershell
npx wrangler secret put PHONE_INDEX_SECRET
npx wrangler deploy
```

Set `ALLOWED_ORIGINS` in `wrangler.toml` to the exact production origin(s)
before deployment. Never use `*`. Configure local development origins only
when needed.

Finally set `PHONE_LOOKUP_ENDPOINT` in the workspace's `phone-config.js` to
the deployed `https://<worker-name>.<account-subdomain>.workers.dev` URL.
Without that value, phone lookup remains disabled and phone numbers are not
registered for discovery.

## API

- `POST /v1/register` with `{ "phoneE164": "+223...", "enabled": true }`
- `POST /v1/search` with `{ "phoneE164": "+223..." }`

Both require `Authorization: Bearer <Firebase ID token>`. A phone lookup match
returns only the user's Firebase UID. Phone ownership is not verified by this
service; entries remain `pending` until an actual verification method is
implemented.
