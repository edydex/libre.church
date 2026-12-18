> Moved on 2026-12-18 from `heritage_study_bible/community-server` into the libre.church repository
> (`server/`), with its history. Install with `server/deploy/bootstrap.sh` from this repository.

# Heritage Community Server

The optional Community Accounts service provides record-level personal reading
progress synchronization without granting church membership. Its authentication,
strict-password, device-revocation, encryption-at-rest, merge/conflict, export,
and retention contract is documented in
[`docs/PERSONAL_PROGRESS_SYNC.md`](docs/PERSONAL_PROGRESS_SYNC.md).

This is the dynamic, self-hostable companion to the Heritage Study Bible app.
It is a separate deployable built on Payload, Next.js, and PostgreSQL. Its
Payload admin manages the same resource types as a static Content Server, plus
member invitations, memberships, events, and RSVPs. Reading plans use an
ordered day builder, so editors can interleave Bible passages and contextual
notes without writing JSON. Experimental cohort tables are retained for later
client work, but the public manifest does not claim unfinished collaboration or
sync features.

## People and slide editing

Open **People → Invite person** to add a church manager or member. Choose the
recipient's role and English or Russian invitation language. They receive a
password setup link and choose their own password. People shows account and
invitation status together, including pending invitations without an account,
email delivery timestamps, acceptance timestamps, and the current church role.
Existing accounts keep their access. **Account Settings → Workspace language**
changes the signed-in person's menus without translating slide content.

Prepare opens with the service order on the left, slide thumbnails in the center,
and the selected output preview on the right. Click a thumbnail to preview it,
double-click to edit, or right-click for slide actions. The **Slides / Edit**
control switches views without losing focused text.

Slide text saves after a short idle pause, including text that still has focus.
The Save button and **Ctrl/Cmd+S** create a manual checkpoint. Open **Version
history** from its visible button or by right-clicking Save. Automatic saves
are grouped into five-minute editing periods; manual checkpoints and restored
versions remain separate. Select an individual saved version to preview its
English, Russian or Stage-Facing Screen slides. **Restore as new version**
keeps earlier history. Concurrent edits require review rather than silently
replacing someone else's changes. Historical image/video previews use the exact
saved revision's asset manifest.

Services with more than twenty compiled slides fold into title-led sections.
Selecting a section opens its slides. Song slides have individual primary-language
choices, and the song title's orange secondary-language subtitle can be hidden
independently of the lyrics. Long Scripture selections show the complete requested
address on their first slide, followed by continuation text. Sermon hints describe
the next slide; the sermon title's Slide Settings can disable those hints.

SyncShow uses this same editor, with private local caching, offline drafts and
reconnection conflict review. In Show, **Adjust** saves edits backstage. Clicking
the slide again or advancing compiles and verifies the latest draft before
updating the projected slides; the current screen stays stable while typing.

The additive `20261001_220000_people_language` and
`20261001_230000_service_save_history` migrations add language preferences and
an internal immutable save-checkpoint log. The existing content journal retains
canonical versions. Run `npm run test:service-history-live` only with the explicit
loopback disposable database and marker documented in its guarded test; this
integration test resets its dedicated fixture schema.

## Local development

1. Copy `.env.example` to `.env` and replace `PAYLOAD_SECRET`.
2. Start PostgreSQL with `docker compose up -d postgres`.
3. Install packages with `npm install --legacy-peer-deps`.
4. Run `npm run dev` and open `http://localhost:3000/admin`.
5. Create the first Payload user, set its `systemRole` to `system-admin`, then
   create a Community and its initial owner Membership. The dashboard's
   **Start here** cards link directly to ordinary tasks including **Plan a
   service**, **Review SyncShow sermons**, **Add a song**, invitations, and
   events.

Without SMTP settings, development uses Nodemailer's local JSON transport and
the magic-link response includes a `debugLink`; no real message is sent.
Public, member-enabled deployments must set real SMTP credentials and HTTPS.
Every production deployment needs strong secrets and backups. Local-only
production can explicitly set `COMMUNITY_AUTH_ENABLED=false` and omit SMTP.

Managed sermon-recording storage is currently a private-only prototype. The
server keeps it disabled unless
`HERITAGE_SYNCSHOW_SERMON_MEDIA_ENABLED=true`; when disabled, discovery omits
the capability and no managed-media endpoint is registered. The
production stack isolates finalized content-addressed objects in the dedicated
`heritage-community-sermon-media` Docker volume, mounted read/write at
`/app/private/sermon-media` while the application root filesystem stays
read-only. Completion returns a durable `202 finalizing` claim and uses
authoritative `GET` polling while a single background worker assembles the
object; expired leases are reclaimed after restart only with live authority.
If that original authority is revoked or expires, maintenance instead expires
the stale upload and removes its private staging so backup is not blocked.
Format 2 quiesced backups include those finalized bytes and refuse
nonexpired active staging. Before database export they run supported quiesced
maintenance, lock the recording tables, prove active/finalizing work is zero,
and immediately remove verified unreferenced objects left by failed finalizers.
They then hash every retained object against its tenant-scoped path and record
a checksummed canonical inventory. Online backup is refused whenever
managed upload is enabled or its database/private store is nonempty. Run
`sudo heritage-community sermon-media-maintenance` for the same supported
quiesced reconciliation outside backup; `status` remains read-only.
Same-disk nightly backups and full-copy retention without deduplication are not
production-ready for a real recording library. Configure verified encrypted
off-device replication and deduplicated retention before relying on this lane
for church recordings. See [the self-hosting guide](docs/SELF_HOSTING.md).

The public static-compatible endpoint is `/heritage-content.json`. Community
discovery is `/.well-known/heritage-community.json`. Community song catalogs
and exact mutable song content require a current member session; anonymous
requests do not expose them. Song responses also send `X-Robots-Tag: noindex,
nofollow, noarchive`. Anonymous access is deliberately limited to eligible
manager-published sermon catalog/detail/passage-index artifacts and possession
of a separately reviewed, revocable song-snapshot bearer link. Use a separate
Content Server for a generally browsable public song library or other public
collections.

SyncShow installations can connect through manager-approved, independently
scoped resources for canonical songs, public-song-link management, canonical
sermons, read-only sermon-publication receipts, and read-only service plans.
Discovery names them `songs`, `songPublicLinks`, `sermons`,
`sermonPublications`, and `servicePlans`.
The service-plan lane imports one reviewed Ready outline into a local
ServiceProject; complete ServiceProjects and ShowPackages are not synchronized.
See
[the SyncShow integration and operator guide](docs/SYNCSHOW_INTEGRATION.md) for
approval, scopes, visibility, publication, planning, expiry/reapproval,
migrations, tests, and safe rollback. The implementation's presence in an
uncommitted integration branch is not proof that it has been merged or
deployed.

New Communities default to invite-only sign-in. Use **People → Invite person**
to send access directly. People combines existing accounts and memberships with
invitation status, language, sent date and accepted date:

- **Member** sends a 15-minute Heritage reader join link.
- **Church leader** or **Church administrator** sends a 24-hour workspace
  password-setup link. The recipient chooses their password and is signed into
  `/admin`; an existing workspace password also accepts the invitation on login.
  No server-wide administrator role is granted. Existing higher roles remain.
- To resend, open the invitation, select **Email this invitation now** and save. The new setup link
  replaces the old one. If it expires, the recipient can use **Forgot Password**
  on `/admin/login`. To cancel before acceptance, uncheck **Invitation is active**.
- Creating an account in **Accounts** does not send email. There is no need to
  create an account separately before inviting someone.

The sent date records acceptance by the configured mail service, not inbox
receipt. A failed mail submission rolls back a workspace invitation and its
new account/setup token so the administrator can retry. Existing active members
may continue to request Heritage reader links.

## Preparing and saving slides

Prepare opens with the service order on the left, slide tiles in the middle and
one preview on the right. Click a tile to preview it, double-click to edit, and
right-click for slide actions. Over 20 compiled slides, the outline folds into
sections; selecting a section opens its slides.

Focused text saves automatically after a short pause. **Ctrl/Cmd+S** records a
manual save, including when the content is unchanged. **Version history** is
available beside Save and by right-clicking Save. Automatic saves by the same
author are grouped into five-minute periods; manual saves and restores remain
separate. Preview a saved version in English, Russian or the stage output before
restoring it as a new version. If another person saves first, the local draft is
kept for an explicit comparison instead of overwriting their changes.

Song slides can choose their primary language individually; the song title's
second language is a separate option. Long Bible readings retain the full
requested address on the first projected slide, with text-only continuation
slides. Sermon next-slide hints describe the upcoming content and can be disabled
in the sermon title's Slide Settings. Account Settings provides English/Russian
menus; invitations can choose the recipient's onboarding language.

The matching SyncShow preview caches this same editor for offline work. Its
**Show → Adjust** edits save backstage: clicking a tile again or advancing takes
the saved draft to the audience. Typing does not change the projected screen.
Offline changes sync on reconnection, with a comparison if the Community version
also changed. This workflow requires the matching updated Community editor and
SyncShow app; updating only the app does not add the new editor to an older server.

## Validation and deployment

```sh
npm run typecheck
npm run test:editor
npm run test:syncshow
npm run build
```

Production must provide `DATABASE_URL`, `PAYLOAD_SECRET`,
`COMMUNITY_PUBLIC_URL`, `COMMUNITY_ID`, `HERITAGE_APP_URL`, and allowed app
origins. Member-enabled servers also require SMTP settings. Run Payload
migrations as part of the release process and back up both PostgreSQL and the
uploaded-media and private-sermon volumes. Public catalog routes fail closed unless `COMMUNITY_ID` resolves
to an existing Community, and only that community's published listings are
exposed. Song catalogs and exact song documents require a current member
session; managers can additionally review private and scheduled songs. Song
rights records should identify the church's license or permission basis. Set
`COMMUNITY_CCLI_LICENSE_NUMBER` so CCLI-covered song sheets can display the
church license number required by CCLI's attribution format. Set
`COMMUNITY_COPYRIGHT_CONTACT_EMAIL` (it falls back to `SMTP_FROM`) so rights
holders have a visible correction or takedown contact.

The SyncShow integration currently depends on these additive migrations:

- `20260725_160000_syncshow_song_library`
- `20260728_234856_syncshow_sermon_roundtrip`
- `20260729_002359_syncshow_sermon_publications`
- `20260729_005039_service_plans`
- `20260729_005827_sermon_passage_index`
- `20260729_010500_syncshow_song_public_links`
- `20260729_045710_syncshow_sermon_change_sources`
- `20260729_130000_service_plan_sermon_readings`
- `20260729_220000_canonical_sermon_preached_date_projection`
- `20260730_120000_song_member_sharing`
- `20260730_230000_sermon_media_staging`

These are eleven integration migrations after five earlier migrations, for a
clean 16-migration chain. The sermon-history migration makes the private sermon
change journal retain every version's exact canonical `documentSource`. Its backfill
accepts only an exact current community/sermon/sync-ID/revision/archive match
whose PostgreSQL 17 SHA-256, JSON identity/archive state, and shared canonical
parser agree. A noncanonical candidate aborts before any schema change; a
remaining unreconstructable staged row raises SQLSTATE `23514`. Down migration
also raises `23514` before dropping distinct historical source bytes.

Payload journal hooks permit only internal creates, reject updates, and
unconditionally reject deletion, including a privileged Local API call with
`overrideAccess: true`. Direct SQL remains the privileged
migration/backup/repair boundary. PostgreSQL backups therefore contain private
canonical sermon text and must be protected accordingly.

Focused validation passes 14/14 sermon-publication endpoint tests and 5/5
history migration tests; the complete Community contract suite passes 264/264, including the
ordinary manager sermon-review tests and the disposable-database/CI wiring
guards. Earlier disposable PostgreSQL 17 runs passed the three underlying live
cases: service-plan lifecycle and scoped reads, song-link lifecycle and tenant
isolation, and real history up/down/up with fail-closed downgrade/upgrade plus
retained bytes after an actual
`payload.delete({ overrideAccess: true })` attempt. The payload cases now
self-seed one canonical sermon through the real transactional endpoint, and CI
wires them to a migrated database while the table-dropping history case runs in
a separate fresh database. The hardened jobs still need their first GitHub
Actions run. Type checking and generated Payload types are clean, and the final
migration has both TypeScript and JSON artifacts.

Rehearse all nine integration migrations against a database copy before
release. Backup and restore validate the custom PostgreSQL dump catalog before
publishing the backup or reaching a destructive restore phase. A guarded CI
regression is also wired after the production-stack smoke test: it creates a
second disposable Compose project and uniquely named volumes, seeds two exact
sermon revisions plus publication/catalog, Ready service-plan pins, a revoked
song link, and media bytes, then runs the real quiesced backup and destructive
restore and compares every retained row and media byte before checking public
health. It refuses to run without the exact disposable marker, GitHub Actions
CI, loopback URL, and `ci-church` identity. This is synthetic recovery coverage;
the workflow result still needs to run, and it does not replace a rehearsal
against a protected copy of production data or a real appliance recovery. The
operator update and restore paths never stop or reconcile an already-running
Cloudflare connector during app quiescence or failure, because that connector
may carry the SSH recovery session. When data safety requires quiescence, the
Community app remains stopped and the public origin can be unavailable while
the recovery transport stays running. A mocked deploy regression covers failed
update migration, destructive restore failure, and `restore --no-start`. The
validated source has been copied onto
`codex/syncshow-community-integration`; those changes remain uncommitted,
unmerged, and undeployed. This source/runtime proof does not replace a real
packaged SyncShow authorization/reapproval, deployed public sermon read,
song-link restart/revoke check, service-plan browser workflow, desktop/phone
accessibility pass, production-copy recovery rehearsal, or physical-venue test.

Membership, RSVP, and encrypted-device identities have compound uniqueness
constraints. Tenant and ownership relationships cannot be reassigned by normal
members, and cross-community plan/event relationships are rejected during
validation.

## Guided production installation

For a clean Debian 12 or 13 headless machine, use the guided installer. It
installs Docker, PostgreSQL, migrations, Cloudflare Tunnel, SMTP verification,
the first administrator/community, scheduled backups, update/restore tools,
and optional laptop no-sleep settings. It is safe to rerun and preserves data
and secrets by default.

See [the fresh-Debian self-hosting guide](docs/SELF_HOSTING.md). After setup,
normal administration is through `sudo heritage-community <command>`.

For an Intel Surface Pro 7, the pre-baked Debian installer and verified macOS
USB writer are documented in [appliance/README.md](appliance/README.md).

### Translation settings for a prepared service

Save the service in **Plan a service**, then open **Translation settings**. The shared operator console loads that service, or lets an operator choose another prepared service. Choose English → Russian or Russian → English, Quality or Economy, generated speech, and optional uploaded sermon notes; use **Save for this service**. Saving does not start translation or open a microphone. On service day, review the saved choices and start from either Community or SyncShow Preview 27 or later.

Economy note sharing is an explicit choice for each translation session. The saved plan remembers which notes were selected, but never persists that sharing choice. A service edit marks its translation settings for review; concurrent saves return a conflict rather than replacing another editor's work. Archived and cancelled services cannot be selected. Unplanned services remain available.

The private companion plan lives on `service-documents.translationPlan`, separately from canonical slide content, revision readiness and offline ShowPackages. The `/api/community/translation/plans` GET/PUT endpoints require a current church manager or a paired SyncShow connection with translation-control scope. Cookie writes require the church origin. A saved plan uses its own revision and the exact canonical service revision. The processor retains an operator-declared service reference with the private session; it is not a server-certified publication or a public congregation field.

Update Community and Multilinguum together through the unified installer. This adds migration `20260913_140000_service_translation_plans`; the shared client advertises `servicePlanVersion: 1`. Tests include authorization/schema/conflict cases and a disposable production-container HTTP scenario with six competing writers against PostgreSQL. No model requests are required to save settings.
