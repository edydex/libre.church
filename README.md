# libre.church

The church app of the Heritage suite: your church's **calendar and events**, **your serving
schedule** and **the church's songs**, straight from your own church's server.

- **Heritage** (the Bible app) is for reading and studying the Bible, reading plans and notes.
- **libre.church** (this app) is for the local church: what's on, when you serve, what we sing.
- **SyncShow** runs the screens on Sunday.

Every church runs its own Heritage Community server. The app keeps no data of its own and
talks only to the church you choose.

## In this repository

- `src/`, `android/`: the church app (libre.church on the web and on Android).
- `server/`: the church's own server (Heritage Community: Payload CMS, Postgres, the APIs the
  church app, libre.show and the Bible app use). Moved here from heritage_study_bible's
  `community-server/`, with its history. See `server/docs/SELF_HOSTING.md`.
- `sandbox/`: a practice church in your browser, with everyone's tab open at once. `npm run sandbox`;
  see `sandbox/README.md`.
- `install/`: the unified installer and operations tool (moved here from edydex/heritage-community).
- `tests/fixtures/`: contract fixtures the server's tests share with the Bible app.

## What it does today

- **Find your church** by its address (for example `yourchurch.heritage.faith`).
- **Calendar**: public events for everyone, members-only events once you sign in. Event pages
  show times, places (with copy address and maps), files you may download, and Zeffy sign-ups.
- **Serving**: see when you serve, answer requests ("I'll be there" / "I can't make it"),
  add away dates, and, for home group leaders, answer "meeting this week?".
- **Songs**: the church's published songs, with lyrics, a second language and chords.
- **Sign in** with a one-time link by email. No password; sessions last 30 days.

Church servers allow `https://libre.church` by default and send sign-in links that open it
(`app: "church"`); see the server's `LIBRE_CHURCH_APP_URL` setting.

## Develop

```bash
npm install
npm run dev      # http://localhost:5173
npm test
npm run build    # static site in dist/
```

To try the app together with the church server, as a guest, an administrator and leaders at the same
time, run `npm run sandbox`: nothing to set up. GitHub plays through it on every change.

For a local church server, set `LIBRE_CHURCH_APP_URL=http://localhost:5173` on it so its
sign-in emails open your dev app.

The calendar, the sign-up form and the rules for changing one are shared with the church server. They
live in `server/packages` and are copied into `vendor/`; after changing them there, run:

```bash
npm run sync-shared
```

## Android app

Every push to `main` that changes the app builds a preview APK and publishes it on this
repository's Releases page as `Preview N`. The newest one is always at
`releases/latest/download/libre-church.apk`. Previews are signed with the preview key in
`android/app/preview-signing.p12`, so each one installs over the last. A store release will
use its own key.

## License

MIT. See [LICENSE](LICENSE).
