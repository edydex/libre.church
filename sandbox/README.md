# Sandbox: a practice church in your browser

```bash
npm run sandbox
```

The first start installs and builds everything (a few minutes); later starts take seconds. It opens a
page with tabs in which you are a guest, the administrator, an organizer and two leaders **at the same time**. It is
the real app, the real church server and libre.show, with a made-up church, so everything works and
what one person does reaches the others within a second.

A copy of the repository on `main` with no changes of its own gets the newest version first, each time
it starts (`-- --no-update` skips that). Without a connection it starts as it is.

Use Chrome, Edge or Firefox. It needs Node.js 22.13 or newer, and nothing else: the database comes with it.

## As a Mac app

Paste this in Terminal. It needs nothing installed first, takes a few minutes, and puts
"libre.church sandbox" in Applications with a window of its own:

```bash
curl -fsSL https://raw.githubusercontent.com/edydex/libre.church/main/sandbox/mac/install.sh | bash
```

Quitting the app stops everything. To remove it, put the app and the folder `~/.libre.church-sandbox`
in the Trash.

**It keeps itself up to date.** When it opens, and every few hours while it is open, it looks on GitHub
for the newest version of `main` that passed the checks below. It prepares that one in the background,
while the practice church stays open, and then says so in the corner of the window. "Restart now" uses
it at once; otherwise it is used the next time the app opens. It never restarts by itself.

- The practice church is kept, and its database is brought up to date.
- If the new version does not start, the one before it comes back, with everything as it was.
- "Check for Updates…" in the app's menu looks right away.
- The Electron and Node.js it runs on are renewed by pasting the line again. That also repairs it.

## Online

`online/` runs the same sandbox at sandbox.libre.church, one for each visitor: see [online/README.md](online/README.md).

## What you can do

- **+** opens more tabs: any person's App, Workspace (events, forms, permissions, songs) or Website,
  libre.show, and the practice Stripe. "Another guest" is one more parent with their own phone.
- **One / Two / Four** puts tabs side by side. ↗ opens a tab in a window of its own.
- **Phones** lets phones on the same Wi-Fi join by scanning a code: as guests, or as a person you pick.
  It is off until you turn it on.
- **Add families** signs up made-up families, one after another, for any event with a form.
- **Start over**: a church starts empty, with only the people who have tabs. Go back to that, or start
  with "Songs and weekly services" or "Kids Camp, filled in". "Keep" saves how it is now as one more point to come back to.
  "Remove the samples" takes the made-up events, families, songs and teams out, and leaves what you added.
- **Mail**: every email the church sends lands in that person's inbox here.
- **Paying**: the card page stands in for Stripe. Press "Fill in the practice card".
  `4000 0000 0000 0002` is declined. Only Stripe's published test cards are taken, with a future date and a code. Refunds and bank payments are in the practice Stripe (**+** → Stripe).

Everything is kept in `sandbox/.data` for next time. `npm run sandbox -- --fresh` starts over,
`-- --help` lists the rest.

## What it never does

It does not contact a real church server, Stripe or anyone's inbox: `lib/outbound.mjs` refuses every
connection that leaves the computer, and the server gets only the settings in `lib/church.mjs`, none of
your own. Phones only reach it while **Phones** is on. It is for trying and showing things, not for a
real church's data.

## How it fits together

`start.mjs` builds the three programs when their code changed, then `sandbox.mjs` starts them:

| Port | What |
| --- | --- |
| 4400 | the page with the tabs, the church app, everyone's mail |
| 4401 | the church's website, workspace and API, the card page, the practice Stripe |
| 4402 | libre.show |
| 4403–4406 | the church server itself, mail, database and Stripe's API: this computer only |

Each person has an address of their own (`admin.sandbox.localhost`, `lead1.sandbox.localhost`, …), so the
browser keeps their sign-ins apart. `lib/gateway.mjs` answers all of them: it passes requests on to the
one church server, puts each visitor's own address into the answers, signs tabs in, and tells every open
page when something in the database changed. `pages/page.js` runs first on each page and does the rest.

## Keeping it in step

The app and the server need nothing special to work here, so new features show up by themselves.
Three things are worth a look when you add one:

- **It should be there from the start**: add it to `seed/seed.mts`, using the server's own API.
- **It should update by itself**: a page that loads its own data registers with `useOnPull` (app) or
  `useRefreshed` (workspace). Pages using `useCached` or server components already do.
- **It should read well in Activity**: add a line to `lib/activity.mjs`. Without one it says something general.

`npm --prefix sandbox test` plays through sign-up, payment, check-in, messages, permissions, refunds,
invitations, phones and starting over in Chrome. GitHub runs it on every change to the app or the server,
and also installs, opens, updates and quits the Mac app on real Macs (`test/mac-app.mjs`, `test/mac-update.mjs`).

The Mac app in Applications is only a small starter (`mac/main.cjs`). Each version is a folder of its own
in `~/.libre.church-sandbox/versions`, with the window (`mac/window.cjs`) and the updater (`mac/update.mjs`)
that belong to it; `mac/versions.cjs` keeps track of which one is in use.
