import { randomBytes } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { PayloadRequest } from 'payload'
import serviceCore from '../../packages/service-core/node.js'
import { transactionDatabase } from './syncDatabase'

// Sharing a service (or a sermon's slides) the way documents are shared: people and teams from the
// church directory as viewers, commenters or editors, and general access for the whole church or
// anyone with the link (view only). Planners with the document's checkbox are always editors.
// Kept in plain tables (migration 20261217_120000_service_sharing), read and written only here.

export type ShareRole = 'viewer' | 'commenter' | 'editor'
export type GeneralAccess = 'restricted' | 'members' | 'link'
export const SHARE_ROLES: ShareRole[] = ['viewer', 'commenter', 'editor']
export const GENERAL_ACCESS: GeneralAccess[] = ['restricted', 'members', 'link']
const RANK: Record<ShareRole, number> = { viewer: 1, commenter: 2, editor: 3 }

/** The stronger of two roles (or the one there is). */
export function strongerRole(a: ShareRole | null, b: ShareRole | null): ShareRole | null {
  if (!a) return b
  if (!b) return a
  return RANK[a] >= RANK[b] ? a : b
}
export const roleAtLeast = (role: ShareRole | null, wanted: ShareRole) => Boolean(role) && RANK[role as ShareRole] >= RANK[wanted]

/**
 * What a signed-in member may do with a shared document: the strongest of their own entry, their
 * teams' entries and the church-wide access ("members" lets every member view; so does "link").
 */
export function resolveShareRole({ access, entries }: { access: GeneralAccess; entries: Array<{ role: ShareRole }> }): ShareRole | null {
  let role: ShareRole | null = access === 'members' || access === 'link' ? 'viewer' : null
  for (const entry of entries) role = strongerRole(role, entry.role)
  return role
}

/** A new link address: 24 random bytes, base64url. */
export const newLinkToken = () => randomBytes(24).toString('base64url')
export const isLinkToken = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_-]{32}$/.test(value)

/**
 * The document as someone who isn't an editor sees it: the operator's notes on each slide and the
 * team's planning notes are left out. Everything that shows on the screens stays.
 */
export function withoutPrivateNotes(documentSource: string) {
  const document = serviceCore.parseHeritageServiceDocumentSource(documentSource, { requireCanonical: false })
  const blank = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(blank)
    if (!value || typeof value !== 'object') return value
    const next: Record<string, unknown> = {}
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      if (key === 'teamNotes') continue
      next[key] = key === 'operatorNotes' && typeof inner === 'string' ? '' : blank(inner)
    }
    return next
  }
  return serviceCore.serializeHeritageServiceDocument(serviceCore.createHeritageServiceDocument(blank(document.project)))
}

type Row = Record<string, unknown>
// A database made from the collections alone (development push, some tests) has no sharing tables
// yet: nothing is shared there. A real church server has them from the migration.
const missingTable = (error: unknown) => [(error as { code?: unknown })?.code, (error as { cause?: { code?: unknown } })?.cause?.code].includes('42P01')
const rows = async (req: PayloadRequest, query: ReturnType<typeof sql>) => {
  try { return ((await transactionDatabase(req).execute(query)) as { rows?: Row[] }).rows || [] } catch (error) { if (missingTable(error)) return []; throw error }
}

export type SharingSettings = { access: GeneralAccess; linkToken: string | null }

export async function sharingSettings(req: PayloadRequest, documentId: number): Promise<SharingSettings> {
  const [row] = await rows(req, sql`SELECT "access", "link_token" FROM "service_document_sharing" WHERE "service_document_id" = ${documentId}`)
  return { access: GENERAL_ACCESS.includes(row?.access as GeneralAccess) ? row!.access as GeneralAccess : 'restricted', linkToken: (row?.link_token as string) || null }
}

/** The person's own entry and their teams' entries on this document. */
export async function entriesFor(req: PayloadRequest, documentId: number, personId: number | null) {
  if (!personId) return [] as Array<{ role: ShareRole }>
  return (await rows(req, sql`
    SELECT s."role" FROM "service_document_shares" s
    WHERE s."service_document_id" = ${documentId}
      AND (s."person_id" = ${personId}
        OR s."team_id" IN (SELECT r."parent_id" FROM "teams_rels" r WHERE r."path" = 'members' AND r."people_id" = ${personId}))
  `)).map(row => ({ role: row.role as ShareRole }))
}

/** Every entry on the document, with the person's or team's name, for the Share dialog. */
export async function listEntries(req: PayloadRequest, documentId: number) {
  return (await rows(req, sql`
    SELECT s."id", s."person_id", s."team_id", s."role", p."full_name" AS "person_name", t."name" AS "team_name",
      (SELECT count(*) FROM "teams_rels" r WHERE r."parent_id" = s."team_id" AND r."path" = 'members') AS "team_size"
    FROM "service_document_shares" s
    LEFT JOIN "people" p ON p."id" = s."person_id"
    LEFT JOIN "teams" t ON t."id" = s."team_id"
    WHERE s."service_document_id" = ${documentId}
    ORDER BY s."id"
  `)).map(row => row.person_id
    ? { type: 'person' as const, id: Number(row.person_id), name: String(row.person_name || 'Someone'), role: row.role as ShareRole }
    : { type: 'team' as const, id: Number(row.team_id), name: String(row.team_name || 'A team'), size: Number(row.team_size || 0), role: row.role as ShareRole })
}

export type EntryInput = { type: 'person' | 'team'; id: number; role: ShareRole }

/** Replaces the document's sharing: general access, the link (kept, made or made anew) and the entries. */
export async function saveSharing(req: PayloadRequest, communityId: number, documentId: number,
  { access, entries, newLink }: { access: GeneralAccess; entries: EntryInput[]; newLink: boolean }) {
  const current = await sharingSettings(req, documentId)
  const linkToken = access === 'link' ? (newLink || !current.linkToken ? newLinkToken() : current.linkToken) : (newLink ? null : current.linkToken)
  const database = transactionDatabase(req)
  await database.execute(sql`
    INSERT INTO "service_document_sharing" ("service_document_id", "community_id", "access", "link_token", "updated_at")
    VALUES (${documentId}, ${communityId}, ${access}, ${linkToken}, now())
    ON CONFLICT ("service_document_id") DO UPDATE SET "access" = EXCLUDED."access", "link_token" = EXCLUDED."link_token", "updated_at" = now()
  `)
  await database.execute(sql`DELETE FROM "service_document_shares" WHERE "service_document_id" = ${documentId}`)
  for (const entry of entries) {
    await database.execute(sql`
      INSERT INTO "service_document_shares" ("service_document_id", "community_id", "person_id", "team_id", "role")
      VALUES (${documentId}, ${communityId}, ${entry.type === 'person' ? entry.id : null}, ${entry.type === 'team' ? entry.id : null}, ${entry.role})
    `)
  }
}

/** The document a link opens, if the link is still on. */
export async function documentIdForLink(req: PayloadRequest, token: string) {
  if (!isLinkToken(token)) return null
  const [row] = await rows(req, sql`SELECT "service_document_id", "community_id" FROM "service_document_sharing" WHERE "link_token" = ${token} AND "access" = 'link'`)
  return row ? { documentId: Number(row.service_document_id), communityId: Number(row.community_id) } : null
}

/** Documents shared with this member: by name, through a team, or with the whole church. */
export async function sharedWith(req: PayloadRequest, communityId: number, personId: number | null) {
  return rows(req, sql`
    SELECT d."id", g."access", array_remove(array_agg(s."role"), NULL) AS "roles"
    FROM "service_documents" d
    LEFT JOIN "service_document_sharing" g ON g."service_document_id" = d."id"
    LEFT JOIN "service_document_shares" s ON s."service_document_id" = d."id"
      AND (s."person_id" = ${personId ?? 0}
        OR s."team_id" IN (SELECT r."parent_id" FROM "teams_rels" r WHERE r."path" = 'members' AND r."people_id" = ${personId ?? 0}))
    WHERE d."community_id" = ${communityId}
      AND (g."access" IN ('members', 'link') OR s."id" IS NOT NULL)
    GROUP BY d."id", g."access"
    ORDER BY d."service_date" DESC NULLS LAST, d."id" DESC
    LIMIT 200
  `).then(found => found.map(row => ({ id: Number(row.id), role: resolveShareRole({ access: (row.access as GeneralAccess) || 'restricted',
    entries: ((row.roles as ShareRole[] | null) || []).map(role => ({ role })) }) as ShareRole })))
}

/** Whether this person may edit anything shared with them (so may add pictures, songs and passages). */
export async function editsSomething(req: PayloadRequest, personId: number | null) {
  if (!personId) return false
  const [row] = await rows(req, sql`
    SELECT 1 FROM "service_document_shares" s
    WHERE s."role" = 'editor' AND (s."person_id" = ${personId}
      OR s."team_id" IN (SELECT r."parent_id" FROM "teams_rels" r WHERE r."path" = 'members' AND r."people_id" = ${personId}))
    LIMIT 1
  `)
  return Boolean(row)
}

// ── Comments and suggestions ─────────────────────────────────────────────────────────────────────

export type CommentStatus = 'open' | 'resolved' | 'accepted' | 'declined'
export const COMMENT_STATUSES: CommentStatus[] = ['open', 'resolved', 'accepted', 'declined']
export type Suggestion = { fieldKey: string; label: string; before: string; after: string }

export async function listComments(req: PayloadRequest, documentId: number, userId: number) {
  return (await rows(req, sql`
    SELECT "id", "parent_id", "item_id", "screen", "body", "suggestion", "status", "author_user_id", "author_name", "resolved_by_name", "created_at", "updated_at"
    FROM "service_document_comments" WHERE "service_document_id" = ${documentId} ORDER BY "created_at", "id"
  `)).map(row => ({
    id: Number(row.id), parentId: row.parent_id ? Number(row.parent_id) : null, itemId: (row.item_id as string) || null, screen: (row.screen as string) || null,
    body: String(row.body || ''), suggestion: (row.suggestion as Suggestion | null) || null, status: row.status as CommentStatus,
    author: { name: String(row.author_name || ''), mine: Number(row.author_user_id) === userId },
    resolvedBy: (row.resolved_by_name as string) || null, createdAt: new Date(row.created_at as string).toISOString(), updatedAt: new Date(row.updated_at as string).toISOString(),
  }))
}

export async function addComment(req: PayloadRequest, input: { documentId: number; communityId: number; parentId: number | null; itemId: string | null; screen: string | null;
  body: string; suggestion: Suggestion | null; userId: number; authorName: string }) {
  const [row] = await rows(req, sql`
    INSERT INTO "service_document_comments" ("service_document_id", "community_id", "parent_id", "item_id", "screen", "body", "suggestion", "author_user_id", "author_name")
    VALUES (${input.documentId}, ${input.communityId}, ${input.parentId}, ${input.itemId}, ${input.screen}, ${input.body},
      ${input.suggestion ? JSON.stringify(input.suggestion) : null}::jsonb, ${input.userId}, ${input.authorName})
    RETURNING "id"
  `)
  return Number(row?.id)
}

export async function findComment(req: PayloadRequest, documentId: number, commentId: number) {
  const [row] = await rows(req, sql`SELECT "id", "parent_id", "author_user_id", "status", "suggestion" FROM "service_document_comments" WHERE "id" = ${commentId} AND "service_document_id" = ${documentId}`)
  return row ? { id: Number(row.id), parentId: row.parent_id ? Number(row.parent_id) : null, authorUserId: Number(row.author_user_id) || null, status: row.status as CommentStatus, suggestion: row.suggestion as Suggestion | null } : null
}

export async function setCommentStatus(req: PayloadRequest, commentId: number, status: CommentStatus, byName: string | null) {
  await transactionDatabase(req).execute(sql`UPDATE "service_document_comments" SET "status" = ${status}, "resolved_by_name" = ${status === 'open' ? null : byName}, "updated_at" = now() WHERE "id" = ${commentId}`)
}

export async function deleteComment(req: PayloadRequest, commentId: number) {
  await transactionDatabase(req).execute(sql`DELETE FROM "service_document_comments" WHERE "id" = ${commentId}`)
}
