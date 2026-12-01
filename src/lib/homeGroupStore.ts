import type { PayloadRequest } from 'payload'
import { cleanGroupNote, leaderIds, upcomingMeetingDates, weekStatus, WEEKS_AHEAD, type GroupWeekRecord, type HomeGroupRecord, type MeetingStatus } from './homeGroups'
import { refId } from './serving'

const CONTEXT = { 'heritage:home-group-week': true }

/** Saves (or, with no status, clears) a group's answer for one meeting date. */
export async function saveGroupWeek(req: PayloadRequest, communityId: number, groupId: number, date: string,
  status: MeetingStatus | null, note: unknown) {
  const existing = (await req.payload.find({ collection: 'home-group-weeks', overrideAccess: true, req, depth: 0, limit: 1,
    where: { and: [{ group: { equals: groupId } }, { date: { equals: date } }] } })).docs[0]
  if (!status) {
    if (existing) await req.payload.delete({ collection: 'home-group-weeks', id: existing.id, overrideAccess: true, req, context: CONTEXT })
    return null
  }
  const data = { status, note: cleanGroupNote(note) }
  return existing
    ? req.payload.update({ collection: 'home-group-weeks', id: existing.id, overrideAccess: true, req, context: CONTEXT, data })
    : req.payload.create({ collection: 'home-group-weeks', overrideAccess: true, req, context: CONTEXT,
      data: { ...data, community: communityId, group: groupId, date } })
}

/** The groups a person leads, with their next meeting dates and answers, for the person's private page. */
export async function groupsLedBy(req: PayloadRequest, communityId: number, personId: number, today: string) {
  const groups = (await req.payload.find({ collection: 'home-groups', overrideAccess: true, req, depth: 0, limit: 50, pagination: false,
    where: { and: [{ community: { equals: communityId } }, { leaders: { in: [personId] } }] } })).docs as unknown as HomeGroupRecord[]
  const led = groups.filter(group => leaderIds(group).includes(personId) && group.active !== false)
  if (!led.length) return []
  const weeks = (await req.payload.find({ collection: 'home-group-weeks', overrideAccess: true, req, depth: 0, limit: 500, pagination: false,
    where: { and: [{ group: { in: led.map(group => group.id) } }, { date: { greater_than_equal: today } }] } })).docs as unknown as GroupWeekRecord[]
  return led.map(group => ({ id: group.id, name: group.name, weekday: group.weekday,
    dates: upcomingMeetingDates(group.weekday, today, WEEKS_AHEAD).map(date => ({ date, ...weekStatus(group.id, date, weeks) })) }))
}

export async function findGroup(req: PayloadRequest, communityId: number, value: unknown) {
  const id = refId(value as number)
  if (!id) return null
  return (await req.payload.find({ collection: 'home-groups', overrideAccess: true, req, depth: 0, limit: 1,
    where: { and: [{ id: { equals: id } }, { community: { equals: communityId } }] } })).docs[0] as unknown as HomeGroupRecord | undefined ?? null
}
