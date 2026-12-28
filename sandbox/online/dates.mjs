// The starting points are filled in when the image is made. Weeks later their dates must still count
// from today: everything moves by whole weeks, so Sunday services stay on Sundays.
import pg from 'pg'

const DAY = 86_400_000, FAR = 70_000
const ISO = /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d))?$/

/** `made`: when the starting point was filled in. Nothing changes during the first week. */
export async function bringUpToDate(client, { made, now = new Date(), timeZone }) {
  const days = Math.floor((now - made) / DAY / 7) * 7
  await client.query(`SET TIME ZONE ${pg.escapeLiteral(timeZone)}`)
  if (days > 0) {
    const columns = (await client.query(`SELECT c.table_schema AS schema, c.table_name AS "table", c.column_name AS name, c.data_type AS type FROM information_schema.columns c
      JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
      WHERE c.table_schema IN ('public', 'sandbox') AND c.is_generated = 'NEVER' AND c.table_name NOT LIKE 'payload_migrations%' AND c.data_type IN ('timestamp with time zone', 'timestamp without time zone', 'date', 'jsonb', 'character varying', 'text')`)).rows
    const tables = Map.groupBy(columns, column => `${pg.escapeIdentifier(column.schema)}.${pg.escapeIdentifier(column.table)}`)
    // The rules between tables hold again at the end; in between, order must not matter.
    await client.query(`BEGIN; SET LOCAL session_replication_role = replica`)
    for (const [table, list] of tables) {
      const moments = list.filter(column => /^(timestamp|date)/.test(column.type)).map(column => pg.escapeIdentifier(column.name))
      // Far away first, then back: two weeks of the same schedule never meet on one date on the way.
      for (const step of moments.length ? [days + FAR, -FAR] : []) await client.query(`UPDATE ${table} SET ${moments.map(name => `${name} = ${name} + interval '${step} days'`).join(', ')}`)
      for (const { name, type } of list.filter(column => !/^(timestamp|date)/.test(column.type))) {
        const column = pg.escapeIdentifier(name)
        const rows = (await client.query(`SELECT ctid::text AS place, ${column} AS value FROM ${table} WHERE ${column}::text ~ '${type === 'jsonb' ? '"\\d{4}-\\d\\d-\\d\\d(T[^"]*)?"' : '^\\d{4}-\\d\\d-\\d\\d(T\\S*)?$'}' ORDER BY 2 DESC`)).rows
        for (const row of rows) {
          const moved = await moveAll(client, row.value, days)
          await client.query(`UPDATE ${table} SET ${column} = $1 WHERE ctid = $2::tid`, [type === 'jsonb' ? JSON.stringify(moved) : moved, row.place])
        }
      }
    }
    await client.query('COMMIT')
  }
  // Within the week, an event a few days ahead may have passed: it takes place a week later.
  await client.query(`UPDATE events SET starts_at = starts_at + interval '7 days', ends_at = ends_at + interval '7 days'
    WHERE recurrence = 'none' AND starts_at > $1::timestamptz + make_interval(days => $2) AND starts_at < now() + interval '1 day'`, [made.toISOString(), days])
  return days
}

/** Dates inside a stored value, moved in the church's own time, so 6 PM stays 6 PM when the clocks change. */
async function moveAll(client, value, days) {
  if (typeof value === 'string') {
    if (!ISO.test(value)) return value
    if (value.length === 10) return new Date(Date.parse(`${value}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10)
    return (await client.query('SELECT $1::timestamptz + make_interval(days => $2) AS at', [value, days])).rows[0].at.toISOString()
  }
  if (Array.isArray(value)) return Promise.all(value.map(item => moveAll(client, item, days)))
  if (value && typeof value === 'object') return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([name, item]) => [name, await moveAll(client, item, days)])))
  return value
}
