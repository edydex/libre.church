// Server-only: the checkbox test inside SQL (kept apart from churchPermissions, which the People page uses in the browser).
import { sql, type SQL } from 'drizzle-orm'
import type { Permission } from './churchPermissions'

/**
 * The same test inside SQL, for checks that lock rows in a transaction. `alias` names the memberships
 * table in the query. True when the membership grants any of `wanted`.
 */
export function membershipGrantsSql(wanted: Permission[], alias?: string): SQL {
  const column = (name: string) => sql.raw(alias ? `"${alias}"."${name}"` : `"${name}"`)
  const listed = sql.join(wanted.map(permission => sql`jsonb_exists(${column('permissions')}, ${permission})`), sql` OR `)
  const sermonsCoverOwn = wanted.includes('own-sermons') ? sql` OR jsonb_exists(${column('permissions')}, 'sermons')` : sql``
  return sql`(${column('role')} IN ('owner', 'admin') OR (${column('role')} = 'leader' AND (${column('permissions')} IS NULL OR jsonb_typeof(${column('permissions')}) = 'null' OR ${listed}${sermonsCoverOwn})))`
}
