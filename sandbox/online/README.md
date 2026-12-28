# The practice church at sandbox.libre.church

Everyone who opens [sandbox.libre.church](https://sandbox.libre.church) gets a practice church of their
own: the same sandbox as `npm run sandbox`, in a small Cloudflare container that starts when they come
and stops when they leave. A page that keeps everything in the browser would not do: the church server
and its database have to run somewhere, and a phone that scans the code has to reach the same ones.

```bash
node sandbox/online/manage.mjs deploy    # put it online, or update it (Docker must be running)
node sandbox/online/manage.mjs status    # what is awake, and the hours used
node sandbox/online/manage.mjs off       # offline within a minute; everything in it is kept
node sandbox/online/manage.mjs check     # build everything as for a deploy, but send nothing
```

## Before the first deploy

1. **Workers Paid plan**, $5 a month, on the account that has libre.church. Containers need it.
2. **DNS**: in the zone libre.church, a record `AAAA`, name `*`, address `100::`, **Proxied**. Addresses
   look like `<church>-<person>-<signature>-app-sandbox.libre.church`, and DNS has no narrower wildcard.
   Names that have their own record are not affected. The free certificate covers all of them, because
   they are one level under libre.church.
3. **Spending limits**, in the dashboard under Billing → Spend Management: see "What it can cost".
4. Wrangler signed in (`npx wrangler login`) with `containers:write`, `workers_scripts:write`,
   `workers_routes:write`, `zone:read` and `account:read`. DNS and billing are done in the dashboard.

To take it away completely: `npx wrangler containers list`, `npx wrangler containers delete <id>`, then
`npx wrangler delete libre-church-sandbox` and the DNS record. That deletes every practice church.

## What it can cost

The numbers in `wrangler.jsonc` are chosen so that containers stay inside what the plan includes:

| Each month | At most | Included |
| --- | --- | --- |
| Memory | 24 hours × 1 GiB = 24 GiB-hours | 25 GiB-hours |
| Processor | 24 hours × ¼ = 360 vCPU-minutes, if never idle | 375 vCPU-minutes |
| Disk | 24 hours × 3 GB = 72 GB-hours | 200 GB-hours |
| Sent by containers | 400 GB | 500 GB or 1 TB, by region |
| Kept while asleep | 40 churches × 60 MB, twice while saving = 4.8 GB | 5 GB |

`FrontDesk` in `worker.mjs` counts hours and bytes over the last 32 days, longer than any billing month,
and holds back a minute for each church that is awake. When they are used up, everything goes to sleep
and new visitors read "Full this month". Besides that: 3 awake at once, 2 hours a day for one church,
6 hours a day for all, asleep after 10 minutes without a visitor, deleted 14 days after the last visit
and at the latest after 30 days. Should the Worker ever lose sight of a container, it stops by itself
within five minutes.

**What this code cannot cap** is requests from strangers: Cloudflare counts each one, even one that is
turned away. 10 million a month are included for Workers (then $0.30 a million) and 1 million for Durable
Objects (then $0.15 a million). `PACE` slows down any one address. The spending limits in the dashboard
stop the rest, but for the whole account: a Workers limit also stops the account's other Workers.
Cloudflare says that they are not exact either.

More hours cost about 2.8 cents each at the most (1 GiB, ¼ processor); see `HOURS_A_MONTH`.

### Why a quarter of a processor

Measured on a fast desktop computer (Ryzen 9 9950X), with the container held to 1 GiB and to that share of
one core. Cloudflare's processors are likely slower, so ⅛ stands in for a quarter of a core half as fast.
The most memory used was 420 MB.

| From the click until | ½ | ¼ | ⅛ |
| --- | --- | --- | --- |
| the desk with its tabs | 3.4 s | 6.4 s | 9.9 s |
| both visible tabs are signed in and filled | 4.6 s | 9.6 s | 17.5 s |
| the workspace opens, first time / again | 1.8 / 0.5 s | 4.1 / 1.5 s | 8.4 / 2.4 s |
| a sign-up shows on the other tab | 0.7 s | 3.4 s | 8.9 s |
| it has started over | 3.3 s | 8.1 s | 15.8 s |

Cloudflare bills the processor only while it works, so ½ would cost no more for the same clicks. But
then the most it could use in 24 hours is 720 vCPU-minutes, and only 375 are included. If ¼ turns out to be
too slow, set `VCPU` to 0.5 and `HOURS_A_MONTH` to 12.

## How it fits together

- `worker.mjs`: the Worker finds the church an address belongs to. `Church` (a Durable Object for each)
  has its key, starts and stops its container, and keeps its archive. `FrontDesk` counts.
- `places.mjs`: the addresses. Each person has one, signed with that church's own key, so a guest cannot
  become the administrator by editing the address. **An address is a key**: whoever has it is that person.
- `server.mjs`: the program in the container. It is `startSandbox()` with other addresses. The container
  has no internet, and `lib/outbound.mjs` is in force inside it as everywhere.
- `archive.mjs`: the database, the points people kept and their files, as one archive. A container's disk
  is empty after every sleep, so this is made when it goes to sleep and every five minutes while something
  changes. When Cloudflare switches off the computer under it, it is saved and carries on in another
  container. If a container breaks, what was done since the last archive is lost.
- `prepare.mjs`: runs while the image is made. It builds everything and fills in the starting points, so
  opening a church takes seconds. `dates.mjs` moves their dates when the image is older, and `own.mjs`
  seals them with each church's own secret.

`deploy` again after changes to the app or the server. A church that sleeps through an update wakes up in
the new version, with its database brought up to date by the server's own migrations.

## Testing

```bash
npm --prefix sandbox run test:online
```

That takes about 8 minutes. The limits can run beside the rest, with a port of their own:

```bash
cd sandbox && LIMITS='^(one practice church|when the month|switched off|when Cloudflare)'
node --test --test-skip-pattern="$LIMITS" online/test/online.mjs &
SANDBOX_ONLINE_PORT=5490 node --test --test-name-pattern="$LIMITS" online/test/online.mjs & wait
```

It needs Docker and Chrome, and nothing at Cloudflare: the Worker runs in `wrangler dev`, the containers in
Docker, and Chrome is told that every `*.libre.church` name is this computer. It opens churches, joins with a
phone by the code, signs up and pays, tries to get into someone else's place, lets them sleep and wake,
and runs into each limit.
