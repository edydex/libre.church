// "Remove the samples": the made-up events, families, songs, teams and people go, and what someone
// added stays. A sample is a row that is also in the filled-in starting point, with the same number
// and name. It stays when someone changed it, or when something that stays needs it.
import pg from 'pg'
import { PEOPLE } from './places.mjs'

/** What tells one row from another besides its number. People with a sign-in have tabs of their own, so they are no samples. */
const KINDS = {
  events: { name: 'title' }, songs: { name: 'title' }, teams: { name: 'name' }, home_groups: { name: 'name' },
  people: { name: `concat_ws(' ', first_name, last_name)`, only: 'user_id IS NULL' }, gifts: { name: 'donor_name' }, event_registrations: { name: `concat_ws(' ', name, email)` },
}
/** Samples something else still needs: a song in a service plan, a team that serves at an event of yours, someone in a team that stays. */
const NEEDED = {
  songs: () => `SELECT song_id FROM service_plans_entries UNION SELECT song_id FROM syncshow_song_member_shares UNION SELECT song_id FROM syncshow_song_public_links`,
  teams: gone => [`SELECT teams_id FROM events_rels WHERE NOT parent_id = ANY($1::int[]) UNION SELECT team_id FROM serving_assignments WHERE NOT event_id = ANY($1::int[]) UNION SELECT team_id FROM service_document_shares`, gone.events],
  people: gone => [`SELECT people_id FROM teams_rels WHERE NOT parent_id = ANY($1::int[]) UNION SELECT people_id FROM home_groups_rels WHERE NOT parent_id = ANY($2::int[]) UNION SELECT person_id FROM serving_assignments WHERE NOT team_id = ANY($1::int[]) AND NOT event_id = ANY($3::int[])
    UNION SELECT preacher_id FROM sermons UNION SELECT person_id FROM service_document_shares`, gone.teams, gone.home_groups, gone.events],
}

const rows = async (client, kind, more = '') => (await client.query(`SELECT id, ${KINDS[kind].name} AS name, (updated_at - created_at > interval '5 seconds') AS changed ${more} FROM ${kind} ${KINDS[kind].only ? `WHERE ${KINDS[kind].only}` : ''} ORDER BY id`)).rows

/** `client`: the practice church. `filled`: the starting point with every sample in it. */
export async function findSamples(client, filled) {
  const gone = {}, stay = {}
  for (const kind of ['events', 'songs', 'teams', 'home_groups', 'people', 'gifts', 'event_registrations']) {
    const samples = new Map((await rows(filled, kind)).map(row => [row.id, row.name])), here = await rows(client, kind)
    const [query, ...values] = [NEEDED[kind]?.(gone) ?? []].flat(1)
    const needed = new Set(query ? (await client.query(query, values)).rows.map(row => Object.values(row)[0]) : [])
    // A sign-up counts as changed when it is marked as paid; the family is a sample all the same.
    const isGone = row => samples.get(row.id) === row.name && (kind === 'event_registrations' || !row.changed) && !needed.has(row.id)
    gone[kind] = here.filter(isGone).map(row => row.id)
    stay[kind] = here.filter(row => !isGone(row))
    if (kind === 'events') gone.titles = here.filter(isGone).map(row => row.name)
  }
  return { gone, stay }
}

/** In plain numbers and names, for the question before it happens. */
export function describeSamples({ gone, stay }) {
  return { any: Object.keys(KINDS).some(kind => gone[kind].length), events: gone.titles, songs: gone.songs.length, teams: gone.teams.length, groups: gone.home_groups.length, people: gone.people.length, families: gone.event_registrations.length, keeps: stay.events.map(row => row.name) }
}

export async function removeSamples(client, filled) {
  await client.query('BEGIN')
  try {
    const { gone } = await findSamples(client, filled)
    // Everything that belongs to a row goes with it; only these would hold an event back.
    await client.query('DELETE FROM event_rsvps WHERE event_id = ANY($1::int[])', [gone.events])
    for (const kind of ['event_registrations', 'gifts', 'events', 'teams', 'home_groups', 'people', 'songs']) await client.query(`DELETE FROM ${kind} WHERE id = ANY($1::int[])`, [gone[kind]])
    // Their payments in the practice Stripe.
    await client.query(`DELETE FROM sandbox.stripe WHERE kind = 'payment' AND (
      (body->'metadata'->>'kind' = 'registration' AND NOT EXISTS (SELECT 1 FROM event_registrations WHERE id::text = body->'metadata'->>'registrationId'))
      OR (body->'metadata'->>'kind' = 'gift' AND NOT EXISTS (SELECT 1 FROM gifts WHERE stripe_payment_intent_id = sandbox.stripe.id)))`)
    await client.query(`UPDATE communities SET calendar_default_location = NULL WHERE calendar_default_location = 'Main hall'`)
    // As in the empty church: without the sample camp, the organizer needs to be able to add events.
    await client.query(`UPDATE memberships SET role = 'leader', permissions = '["events"]' WHERE role = 'member' AND user_id = (SELECT id FROM users WHERE email = $1)`, [PEOPLE.event.email])
    await client.query('COMMIT')
  } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error }
}

/** Opens both databases for `work`, and closes them again. */
export async function withSamples(database, working, work) {
  const [client, filled] = [working, 'start_camp'].map(name => new pg.Client({ connectionString: database.url(name) }))
  try { await Promise.all([client.connect(), filled.connect()]); return await work(client, filled) } finally { await Promise.all([client.end(), filled.end()].map(end => end.catch(() => {}))) }
}
