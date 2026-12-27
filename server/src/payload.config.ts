import { calendarMcpEndpoints } from './endpoints/calendarMcp'
import { WorkspaceActivity } from './collections/WorkspaceActivity'
import { workspaceActivityEndpoints } from './endpoints/workspaceActivity'
import { ServiceDocumentSaves } from './collections/ServiceDocumentSaves'
import { serviceHistoryEndpoints } from './endpoints/serviceHistory'
import { bookReadAlongEndpoints } from '@/endpoints/bookReadAlong'
import { BibleTranslations } from './collections/BibleTranslations'
import { bibleImportEndpoints } from './endpoints/bibleImports'
import { sermonPresentationEndpoints } from './endpoints/sermonPresentations'
import { calendarEndpoints } from './endpoints/calendar'
import { eventRegistrationEndpoints } from './endpoints/eventRegistration'
import { eventManageEndpoints } from './endpoints/eventManage'
import { eventTeamEndpoints } from './endpoints/eventTeams'
import { showLiveEndpoints } from './endpoints/showLive'
import { serviceEditingEndpoints } from './endpoints/serviceEditing'
import { postgresAdapter, type PostgresAdapterArgs } from '@payloadcms/db-postgres'
import { nodemailerAdapter } from '@payloadcms/email-nodemailer'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { sql } from 'drizzle-orm'
import { check } from 'drizzle-orm/pg-core'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildConfig } from 'payload'
import { en } from '@payloadcms/translations/languages/en'
import { ru } from '@payloadcms/translations/languages/ru'
import { workspaceAccountEndpoints } from '@/endpoints/workspaceAccount'
import sharp from 'sharp'
import { Books } from '@/collections/Books'
import { Commentaries } from '@/collections/Commentaries'
import { Communities } from '@/collections/Communities'
import { CommunityInvites } from '@/collections/CommunityInvites'
import { CommunityAuthChallenges } from '@/collections/CommunityAuthChallenges'
import { CommunityAuthRateLimits } from '@/collections/CommunityAuthRateLimits'
import { CommunitySessions } from '@/collections/CommunitySessions'
import { EncryptedSync } from '@/collections/EncryptedSync'
import { EventRsvps } from '@/collections/EventRsvps'
import { EventRegistrations } from '@/collections/EventRegistrations'
import { Households } from '@/collections/Households'
import { Teams } from '@/collections/Teams'
import { HomeGroups } from '@/collections/HomeGroups'
import { HomeGroupWeeks } from '@/collections/HomeGroupWeeks'
import { homeGroupEndpoints } from '@/endpoints/homeGroups'
import { zeffyEndpoints } from '@/endpoints/zeffy'
import { stripeEndpoints } from '@/endpoints/stripe'
import { peopleAccessEndpoints } from '@/endpoints/peopleAccess'
import { ServingAssignments } from '@/collections/ServingAssignments'
import { ServingBlockouts } from '@/collections/ServingBlockouts'
import { ServingDateTeams } from '@/collections/ServingDateTeams'
import { servingEndpoints } from '@/endpoints/serving'
import { People } from '@/collections/People'
import { PeoplePhotos } from '@/collections/PeoplePhotos'
import { meEndpoints } from '@/endpoints/me'
import { churchInviteEndpoints } from '@/endpoints/churchInvites'
import { Events } from '@/collections/Events'
import { EventFiles } from '@/collections/EventFiles'
import { eventFileEndpoints } from '@/endpoints/eventFiles'
import { eventDateEndpoints } from '@/endpoints/eventDates'
import { Media } from '@/collections/Media'
import { Memberships } from '@/collections/Memberships'
import { Gifts } from '@/collections/Gifts'
import { PlanCohorts } from '@/collections/PlanCohorts'
import { PlanNotes } from '@/collections/PlanNotes'
import { ReadingPlans } from '@/collections/ReadingPlans'
import { ServiceDocuments } from '@/collections/ServiceDocuments'
import { ServicePlans } from '@/collections/ServicePlans'
import { Sermons } from '@/collections/Sermons'
import { Songs } from '@/collections/Songs'
import { SyncShowConnections } from '@/collections/SyncShowConnections'
import { SyncShowDeviceGrants } from '@/collections/SyncShowDeviceGrants'
import { SyncShowSermonChanges } from '@/collections/SyncShowSermonChanges'
import { SyncShowServiceDocumentChanges } from '@/collections/SyncShowServiceDocumentChanges'
import { SyncShowSermonPublicationCatalogs } from '@/collections/SyncShowSermonPublicationCatalogs'
import { SyncShowSermonPublications } from '@/collections/SyncShowSermonPublications'
import { SyncShowSongPublicLinks } from '@/collections/SyncShowSongPublicLinks'
import { SyncShowSongMemberShares } from '@/collections/SyncShowSongMemberShares'
import { SyncAccountEvents } from '@/collections/SyncAccountEvents'
import { SyncConflicts } from '@/collections/SyncConflicts'
import { SyncDevices } from '@/collections/SyncDevices'
import { SyncRecords } from '@/collections/SyncRecords'
import { Users } from '@/collections/Users'
import { authEndpoints } from '@/endpoints/auth'
import { accountEndpoints } from '@/endpoints/account'
import { managerSermonPublicationEndpoints } from '@/endpoints/sermonPublications'
import { managerSermonPreparationEndpoints } from '@/endpoints/sermonPreparations'
import { sermonMediaEndpoints } from '@/endpoints/sermonMedia'
import { managerServiceDocumentEndpoints } from '@/endpoints/serviceDocuments'
import { serviceSharingEndpoints } from './endpoints/serviceSharing'
import { startSermonMediaMaintenance } from '@/lib/syncshow/SermonMediaMaintenance'
import { songPublicLinkEndpoints } from '@/endpoints/songPublicLinks'
import { songMemberSharingEndpoints } from '@/endpoints/songMemberSharing'
import { syncShowEndpoints } from '@/endpoints/syncShow'
import { translationEndpoints } from '@/endpoints/translation'
import { syncEndpoints } from '@/endpoints/sync'
import { backfillSongSyncDocuments } from '@/lib/backfillSongSyncDocuments'
import { bootstrapInstallation } from '@/lib/bootstrapInstallation'
import { getConfiguredCommunityId } from '@/lib/configuredCommunity'
import { communityAuthEnabled, publicUrl } from '@/lib/publicConfig'
import { seedConfiguredSongs } from '@/lib/seedConfiguredSongs'
import { ensurePublicSermonCatalog } from '@/lib/syncshow/SermonPublicationStore'
import { migrations } from '@/migrations'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const appOrigins = (process.env.HERITAGE_APP_ORIGINS || 'http://localhost:5173,http://localhost:4173')
  .split(',')
  .map(value => value.trim())
  .filter(Boolean)
const communityOrigin = new URL(publicUrl).origin
// libre.church, the church app of the same suite, talks to every church's server, and so does
// libre.show, where services are prepared and presented (signed in through libre.church).
const churchAppOrigin = new URL(process.env.LIBRE_CHURCH_APP_URL || 'https://libre.church').origin
const showAppOrigin = new URL(process.env.LIBRE_SHOW_APP_URL || 'https://libre.show').origin
const allowedOrigins = [...new Set([...appOrigins, communityOrigin, churchAppOrigin, showAppOrigin])]

type RawRelationshipColumn = {
  name?: string
  reference?: { onDelete?: string }
}

const restrictSermonSystemParentDeletes: NonNullable<
  PostgresAdapterArgs['beforeSchemaInit']
>[number] = ({ adapter, schema }) => {
  const rawTables = (adapter as {
    rawTables?: Record<string, { columns?: Record<string, RawRelationshipColumn> }>
  }).rawTables
  for (const [tableName, label, parentColumnNames] of [
    ['syncshow_sermon_changes', 'journal', ['community_id', 'sermon_id']],
    ['syncshow_sermon_publications', 'publication', ['community_id', 'sermon_id']],
    ['syncshow_sermon_publication_catalogs', 'publication catalog', ['community_id']],
    ['syncshow_song_public_links', 'song public link', ['community_id', 'song_id']],
    ['syncshow_song_member_shares', 'song member-sharing receipt', ['community_id', 'song_id']],
  ] as const) {
    const columns = Object.values(rawTables?.[tableName]?.columns || {})
    const requiredParentColumns = new Set<string>(parentColumnNames)
    for (const column of columns) {
      if (!column.name || !requiredParentColumns.has(column.name)) continue
      if (!column.reference) {
        throw new Error(
          `SyncShow sermon ${label} column ${column.name} lost its parent foreign key.`,
        )
      }
      column.reference.onDelete = 'restrict'
      requiredParentColumns.delete(column.name)
    }
    if (requiredParentColumns.size) {
      throw new Error(
        `SyncShow sermon ${label} schema is missing: ${[...requiredParentColumns].join(', ')}.`,
      )
    }
  }
  return schema
}

export const preserveSermonHistoryChecksum: NonNullable<
  PostgresAdapterArgs['afterSchemaInit']
>[number] = ({ extendTable, schema }) => {
  const journal = schema.tables.syncshow_sermon_changes
  if (!journal) {
    throw new Error('The SyncShow sermon change journal schema is missing.')
  }
  extendTable({
    table: journal,
    extraConfig: columns => ({
      documentRevision: check(
        'syncshow_sermon_changes_document_revision_check',
        sql`${columns.revision} ~ '^[0-9a-f]{64}$' AND encode(sha256(convert_to(${columns.documentSource}, 'UTF8')), 'hex') = ${columns.revision}`,
      ),
    }),
  })
  return schema
}

export default buildConfig({
  i18n: { supportedLanguages: { en, ru }, fallbackLanguage: 'en' },
  admin: {
    user: Users.slug,
    importMap: { baseDir: path.resolve(dirname) },
    components: {
      beforeLogin: ['@/components/WorkspaceSignInGuide'],
      Nav: '@/components/AdminNavServer',
      providers: ['@/components/WorkspaceLocalization#WorkspaceLocalizationProvider', '@/components/WorkspaceActivityProvider'],
      views: {
        people: { Component: '@/components/People', exact: true, meta: { title: 'People' }, path: '/people' },
        // Signed in, but the workspace is not for them (Basic members): point them to the church app.
        unauthorized: { Component: '@/components/WorkspaceUnauthorized' },
        serving: { Component: '@/components/Serving', exact: true, meta: { title: 'Serving' }, path: '/serving' },
        signups: { Component: '@/components/Signups', exact: true, meta: { title: 'Sign-ups' }, path: '/sign-ups' },
        songReport: { Component: '@/components/SongReport', exact: true, meta: { title: 'Song report' }, path: '/song-report' },
        churchSettings: { Component: '@/components/ChurchSettings', exact: true, meta: { title: 'Church settings' }, path: '/church-settings' },
        dashboard: {
          Component: '@/components/AdminDashboard',
          exact: true,
          meta: {
            title: 'Church workspace',
          },
        },
        bibleTranslations: {
          Component: '@/components/BibleTranslations', exact: true,
          meta: { title: 'Bible translations' }, path: '/bible-translations',
        },
        liveTranslation: {
          Component: '@/components/LiveTranslation',
          exact: true,
          meta: { title: 'Live translation' },
          path: '/live-translation',
        },
        planService: {
          Component: '@/components/PlanService',
          exact: true,
          meta: {
            title: 'Plan a service',
          },
          path: '/plan-service',
        },
        prepareSermon: {
          Component: '@/components/PrepareSermon',
          exact: true,
          meta: {
            title: 'Prepare a sermon',
          },
          path: '/prepare-sermon',
        },
        sermonPublications: {
          Component: '@/components/SermonPublicationReview',
          exact: true,
          meta: {
            title: 'Review sermon publications',
          },
          path: '/sermon-publications',
        },
      },
    },
    meta: {
      titleSuffix: ' — Heritage Community',
    },
  },
  collections: [
    BibleTranslations,
    Users,
    WorkspaceActivity,
    CommunitySessions,
    CommunityAuthChallenges,
    CommunityAuthRateLimits,
    Communities,
    Memberships,
    Gifts,
    People,
    PeoplePhotos,
    Households,
    Teams,
    ServingAssignments,
    ServingBlockouts,
    ServingDateTeams,
    HomeGroups,
    HomeGroupWeeks,
    CommunityInvites,
    Media,
    ReadingPlans,
    Songs,
    SyncShowSongMemberShares,
    SyncShowSongPublicLinks,
    SyncShowDeviceGrants,
    SyncShowConnections,
    Sermons,
    ServicePlans,
    ServiceDocuments,
    ServiceDocumentSaves,
    SyncShowServiceDocumentChanges,
    SyncShowSermonChanges,
    SyncShowSermonPublications,
    SyncShowSermonPublicationCatalogs,
    Books,
    Commentaries,
    PlanCohorts,
    PlanNotes,
    Events,
    EventFiles,
    EventRsvps,
    EventRegistrations,
    EncryptedSync,
    SyncDevices,
    SyncRecords,
    SyncConflicts,
    SyncAccountEvents,
  ],
  cors: allowedOrigins,
  // Heritage clients use scoped Community bearer tokens. Only the Community
  // origin may wield Payload's privileged admin cookie.
  csrf: [communityOrigin],
  db: postgresAdapter({
    afterSchemaInit: [preserveSermonHistoryChecksum],
    beforeSchemaInit: [restrictSermonSystemParentDeletes],
    pool: { connectionString: process.env.DATABASE_URL || '' },
    prodMigrations: migrations,
  }),
  editor: lexicalEditor(),
  email: nodemailerAdapter({
    defaultFromAddress: process.env.SMTP_FROM || 'heritage@example.church',
    defaultFromName: process.env.SMTP_FROM_NAME || 'Heritage Community',
    transportOptions: communityAuthEnabled && process.env.SMTP_HOST
      ? {
          host: process.env.SMTP_HOST,
          port: Number(process.env.SMTP_PORT || 587),
          secure: Number(process.env.SMTP_PORT || 587) === 465,
          auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
        }
      : { jsonTransport: true },
  }),
  endpoints: [
    ...bibleImportEndpoints,
    ...calendarEndpoints,
    ...eventRegistrationEndpoints,
    ...eventManageEndpoints,
    ...eventTeamEndpoints,
    ...showLiveEndpoints,
    ...serviceEditingEndpoints,
    ...servingEndpoints,
    ...meEndpoints,
    ...churchInviteEndpoints,
    ...homeGroupEndpoints,
    ...zeffyEndpoints,
    ...stripeEndpoints,
    ...peopleAccessEndpoints,
    ...eventFileEndpoints,
    ...eventDateEndpoints,
    ...calendarMcpEndpoints,
    ...sermonPresentationEndpoints,
    ...serviceHistoryEndpoints,
    ...authEndpoints,
    ...accountEndpoints,
    ...workspaceAccountEndpoints,
    ...workspaceActivityEndpoints,
    ...syncEndpoints,
    ...syncShowEndpoints,
    ...translationEndpoints,
    ...songPublicLinkEndpoints,
    ...songMemberSharingEndpoints,
    ...managerSermonPreparationEndpoints,
    ...managerSermonPublicationEndpoints,
    ...sermonMediaEndpoints,
    ...managerServiceDocumentEndpoints,
    ...serviceSharingEndpoints,
    ...bookReadAlongEndpoints,
  ],
  onInit: async payload => {
    await bootstrapInstallation(payload)
    const communityId = await getConfiguredCommunityId(payload)
    if (communityId != null) await ensurePublicSermonCatalog(payload, communityId)
    await seedConfiguredSongs(payload)
    await backfillSongSyncDocuments(payload)
    await startSermonMediaMaintenance(payload)
  },
  secret: process.env.PAYLOAD_SECRET || '',
  serverURL: publicUrl,
  sharp,
  telemetry: false,
  typescript: { outputFile: path.resolve(dirname, 'payload-types.ts') },
})
