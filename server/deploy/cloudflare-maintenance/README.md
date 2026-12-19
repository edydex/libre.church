# "Being updated" page during updates (optional)

While `heritage-community update` has the app stopped (for the safety backup, and again for the
database migration), visitors would otherwise see Cloudflare's "Bad gateway" error. This Worker
answers instead, with a short page in English and Russian and a countdown from the moment the
update said it was starting. The page reloads itself as soon as the site is back. The church app
(libre.church) gets the same message as JSON and shows it as its usual error line.

The Worker passes every request to the server unchanged. It answers only when the server can't:

- If the update has said it is starting, it shows "The site is being updated" with the countdown.
- If not (an unplanned outage), it shows "The site will be back soon" without a countdown.

## What the update does

If `/etc/default/heritage-community` sets these, `update` sends `start` before its safety backup
and `end` once the site is healthy again:

```
HERITAGE_MAINTENANCE_URL=https://church.example.org/__heritage/maintenance
HERITAGE_MAINTENANCE_TOKEN_FILE=/opt/heritage-community/config/maintenance-token
HERITAGE_MAINTENANCE_MINUTES=15
```

The token file is readable by root only (`chmod 600`). If the notice cannot be sent, the update
prints a warning and carries on. A notice that is never ended expires an hour after its countdown.

The nightly backup (3:00 AM by default) stops the app for a few minutes too. With the same
settings, it sends `start` with a 5-minute countdown (`HERITAGE_BACKUP_MAINTENANCE_MINUTES`) and
`end` once the app is healthy again. Backups you run by hand don't send a notice.

## Setting it up

You need a Cloudflare account that runs the church site's hostname. Wrangler must be signed in
with permission for Workers, Workers KV and Workers routes (`npx wrangler login`).

1. Create the KV namespace: `npx wrangler kv namespace create heritage-maintenance`.
2. Copy `wrangler.example.toml` to `wrangler.toml`. Set the hostname, zone and KV namespace id.
3. Deploy: `npx wrangler deploy`.
4. On the server, make a token:
   `openssl rand -hex 32 | sudo tee /opt/heritage-community/config/maintenance-token >/dev/null; sudo chmod 600 /opt/heritage-community/config/maintenance-token`.
5. Give the Worker the same token: `npx wrangler secret put MAINTENANCE_TOKEN`.
6. Add the three lines above to `/etc/default/heritage-community`.

To check it, send `GET https://church.example.org/__heritage/maintenance`. It answers
`{"maintenance":false}` between updates.

Every request to the site runs the Worker. Cloudflare's free plan allows 100,000 a day. In the
Cloudflare dashboard, check that the route's request limit failure mode is "Fail open (proceed)".
Then, if the Worker can't run, requests go straight to the server as before.
