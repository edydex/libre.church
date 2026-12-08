import { createHmac, randomBytes } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { Payload } from 'payload'
import { communityPublicConfig } from '@/lib/publicConfig'
import { createOpaqueToken, hashOpaqueToken } from '@/lib/tokens'
import { workspaceLanguage } from './workspaceLanguage'

export const MAGIC_LINK_MINUTES = 15
/** An invitation's link waits a week, long enough to remind someone in person on Sunday. */
export const INVITATION_LINK_DAYS = 7

type ChallengeDatabase = {
  execute: (query: unknown) => Promise<{ rows?: Array<Record<string, unknown>> }>
}

function challengeDatabase(payload: Payload) {
  const database = (payload.db as unknown as { drizzle?: ChallengeDatabase }).drizzle
  if (!database?.execute) throw new Error('Community authentication storage is unavailable.')
  return database
}

/**
 * The apps a sign-in link may open. A request only names one of these; the address itself
 * always comes from the server's own settings, so a link can never be sent somewhere else.
 */
export type CommunityApp = 'heritage' | 'church'
const APP_URLS: Record<CommunityApp, { variable: string; fallback: string }> = {
  heritage: { variable: 'HERITAGE_APP_URL', fallback: 'https://heritage.faith' },
  church: { variable: 'LIBRE_CHURCH_APP_URL', fallback: 'https://libre.church' },
}
export const communityApp = (value: unknown): CommunityApp => value === 'church' ? 'church' : 'heritage'

export function trustedAppUrl(app: CommunityApp = 'heritage') {
  const { variable, fallback } = APP_URLS[app]
  const configured = (process.env[variable] || fallback).replace(/\/+$/, '')
  const url = new URL(configured)
  if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') {
    throw new Error(`${variable} must use HTTPS in production.`)
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error(`${variable} is not a trusted application origin.`)
  }
  return url.href.replace(/\/+$/, '')
}

/** The one-time link in a sign-in email: the Bible app's callback, or libre.church's. */
export function signInLink(app: CommunityApp, server: string, token: string, flow: string, purpose: string) {
  const query = `server=${encodeURIComponent(server)}&token=${encodeURIComponent(token)}&flow=${flow}&purpose=${purpose}`
  return app === 'church' ? `${trustedAppUrl('church')}/callback?${query}` : `${trustedAppUrl('heritage')}/#/community/callback?${query}`
}

function htmlEscape(value: unknown) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

export async function sendCommunityMagicLinkEmail({
  payload,
  email,
  displayName,
  invitation = false,
  preferredLanguage,
  userID,
  deviceId = 'legacy-community-device',
  deviceName = 'Heritage device',
  platform = 'unknown',
  purpose = 'sign-in',
  flow = 'community',
  app = 'heritage',
  lifetimeMinutes = MAGIC_LINK_MINUTES,
}: {
  payload: Payload
  email: string
  displayName?: string | null
  invitation?: boolean
  preferredLanguage?: string | null
  userID?: number | string
  deviceId?: string
  deviceName?: string
  platform?: string
  purpose?: 'sign-in' | 'reverify'
  flow?: 'community' | 'sync'
  app?: CommunityApp
  /** How long the link works; invitations last days, ordinary sign-in links minutes. */
  lifetimeMinutes?: number
}) {
  let user = userID
    ? await payload.findByID({
        collection: 'users',
        id: userID,
        depth: 0,
        overrideAccess: true,
      })
    : (await payload.find({
        collection: 'users',
        depth: 0,
        limit: 1,
        overrideAccess: true,
        where: { email: { equals: email } },
      })).docs[0]

  if (!user) {
    try {
      user = await payload.create({
        collection: 'users',
        overrideAccess: true,
        data: {
          email,
          displayName: displayName || email.split('@')[0] || 'Reader',
          password: randomBytes(32).toString('base64url'),
          systemRole: 'member',
          accountProtection: 'email',
          syncGeneration: 1,
          preferredLanguage: workspaceLanguage(preferredLanguage),
        },
      })
    } catch {
      // Two sign-in requests for a previously unseen address may race on the
      // auth collection's unique email constraint. Reuse the winner; do not
      // disclose the collision or create a second identity.
      user = (await payload.find({
        collection: 'users',
        depth: 0,
        limit: 1,
        overrideAccess: true,
        where: { email: { equals: email } },
      })).docs[0]
      if (!user) throw new Error('Community authentication storage is unavailable.')
    }
  }

  const token = createOpaqueToken()
  const expiresAt = new Date(Date.now() + lifetimeMinutes * 60_000).toISOString()
  const now = new Date().toISOString()
  const emailHash = createHmac('sha256', payload.secret)
    .update(String(user.email || email).trim().toLowerCase())
    .digest('hex')
  const tokenHash = hashOpaqueToken(token)
  const lockKey = `community-auth-challenge:${user.id}:${purpose}:${deviceId}`
  const database = challengeDatabase(payload)

  // Superseding an earlier link and inserting its replacement are one SQL
  // statement, protected by a transaction-scoped advisory lock. A resend on
  // another server process therefore cannot leave two usable links or a gap
  // with no usable link.
  const created = await database.execute(sql`
    WITH "challenge_lock" AS MATERIALIZED (
      SELECT pg_advisory_xact_lock(hashtext(${lockKey})) AS "held"
    ),
    "superseded" AS (
      UPDATE "community_auth_challenges"
         SET "superseded_at" = ${now}, "updated_at" = ${now}
        FROM "challenge_lock"
       WHERE "user_id" = ${Number(user.id)}
         AND "purpose" = CAST(${purpose} AS "enum_community_auth_challenges_purpose")
         AND "device_id" = ${deviceId}
         AND "consumed_at" IS NULL
         AND "superseded_at" IS NULL
      RETURNING "community_auth_challenges"."id"
    )
    INSERT INTO "community_auth_challenges" (
      "user_id", "email_hash", "token_hash", "purpose", "flow",
      "device_id", "device_name", "platform", "requires_password",
      "expires_at", "failed_attempts", "updated_at", "created_at"
    )
    SELECT
      ${Number(user.id)}, ${emailHash}, ${tokenHash},
      CAST(${purpose} AS "enum_community_auth_challenges_purpose"),
      CAST(${flow} AS "enum_community_auth_challenges_flow"),
      ${deviceId}, ${deviceName}, ${platform},
      ${user.accountProtection === 'strict-password'}, ${expiresAt}, 0, ${now}, ${now}
    FROM "challenge_lock"
    RETURNING "id"
  `)
  const challengeId = Number(created.rows?.[0]?.id)
  if (!Number.isSafeInteger(challengeId) || challengeId < 1) {
    throw new Error('Community authentication storage is unavailable.')
  }

  // Synchronizing reading data is a Bible app task, so those links always open Heritage.
  const link = signInLink(flow === 'sync' ? 'heritage' : app, communityPublicConfig.publicUrl, token, flow, purpose)
  const escapedLink = htmlEscape(link)
  const escapedName = htmlEscape(communityPublicConfig.name)
  const ru = workspaceLanguage(preferredLanguage || user.preferredLanguage) === 'ru'
  const subject = invitation
    ? (ru ? `Приглашение: ${communityPublicConfig.name}` : `You’re invited to ${communityPublicConfig.name}`)
    : (ru ? `Вход: ${communityPublicConfig.name}` : `Sign in to ${communityPublicConfig.name}`)
  const appHost = (() => { try { return new URL(link).host } catch { return '' } })()
  const churchApp = flow !== 'sync' && app === 'church'
  const introduction = invitation
    ? (churchApp
      ? (ru ? `${communityPublicConfig.name} приглашает вас в приложение церкви ${appHost}: там ваше служение, календарь церкви и песни.`
        : `${communityPublicConfig.name} invited you to its church app, ${appHost}, where you can see when you serve, the church calendar and songs.`)
      : (ru ? `${communityPublicConfig.name} приглашает вас присоединиться к Heritage Community.` : `${communityPublicConfig.name} invited you to join its Heritage Community.`))
    : (ru ? `Воспользуйтесь одноразовой ссылкой для входа в ${communityPublicConfig.name}.` : `Use this one-time link to sign in to ${communityPublicConfig.name}.`)
  const days = Math.round(lifetimeMinutes / (24 * 60))
  const lasts = lifetimeMinutes >= 24 * 60
    ? (ru ? `Ссылка действует ${days} ${days === 1 ? 'день' : days < 5 ? 'дня' : 'дней'}.` : `This link works for ${days} ${days === 1 ? 'day' : 'days'}.`)
    : (ru ? `Ссылка действует ${lifetimeMinutes} минут.` : `This link expires in ${lifetimeMinutes} minutes.`)
  const afterwards = invitation && churchApp
    ? (ru ? ` Если срок истёк, откройте ${appHost} и войдите с этим адресом электронной почты.` : ` If it has expired, open ${appHost} and sign in with this email address.`)
    : ''
  const ignore = ru ? 'Если вы не ожидали это письмо, просто проигнорируйте его.' : 'If you did not expect this, you can ignore this email.'

  try {
    await payload.sendEmail({
      to: email,
      subject,
      text: `${introduction}\n\n${link}\n\n${lasts}${afterwards}\n\n${ignore}`,
      html: `<p>${htmlEscape(introduction)}</p><p><a href="${escapedLink}">${ru ? (invitation ? 'Присоединиться' : 'Войти') : (invitation ? `Join ${escapedName}` : `Sign in to ${escapedName}`)}</a></p><p>${htmlEscape(`${lasts}${afterwards} ${ignore}`)}</p>`,
    })
  } catch {
    // Never leave a usable token behind when SMTP rejected the message. The
    // public request endpoint deliberately hides this distinction to avoid
    // turning mail health into an address-enumeration oracle.
    try {
      await database.execute(sql`
        UPDATE "community_auth_challenges"
           SET "superseded_at" = now(), "updated_at" = now()
         WHERE "id" = ${challengeId}
           AND "consumed_at" IS NULL
      `)
    } catch {
      payload.logger.warn('A failed Heritage sign-in email challenge could not be invalidated.')
    }
    throw new Error('The sign-in email could not be accepted by the mail service.')
  }

  return { expiresAt, link, user }
}
