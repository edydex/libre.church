import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { cleanGroupNote, normalizeVisitRequest, sortGroups, upcomingMeetingDates, weekStatus } from '../src/lib/homeGroups'
import { visitRequestContent } from '../src/lib/homeGroupEmail'
import { migrations } from '../src/migrations'

test('a group’s next meetings start today on its day, otherwise on the next such day', () => {
  // 2026-12-01 is a Tuesday.
  assert.deepEqual(upcomingMeetingDates('tuesday', '2026-12-01', 3), ['2026-12-01', '2026-12-08', '2026-12-15'])
  assert.deepEqual(upcomingMeetingDates('tuesday', '2026-12-02', 2), ['2026-12-08', '2026-12-15'])
  assert.deepEqual(upcomingMeetingDates('friday', '2026-11-30', 1), ['2026-12-04'])
  assert.deepEqual(upcomingMeetingDates('sunday', '2026-12-05', 1), ['2026-12-06'])
})

test('each week is meeting, not meeting, or not answered yet, with an optional short public note', () => {
  const weeks = [{ id: 1, group: 7, date: '2026-12-01', status: 'meeting' as const, note: 'Pavel’s house, 7pm' }, { id: 2, group: { id: 8 }, date: '2026-12-01', status: 'not-meeting' as const }]
  assert.deepEqual(weekStatus(7, '2026-12-01', weeks), { status: 'meeting', note: 'Pavel’s house, 7pm' })
  assert.deepEqual(weekStatus(8, '2026-12-01', weeks), { status: 'not-meeting', note: null })
  assert.deepEqual(weekStatus(7, '2026-12-08', weeks), { status: 'unknown', note: null })
  assert.equal(cleanGroupNote('  Pavel’s   house,\n7pm '), 'Pavel’s house, 7pm')
  assert.equal(cleanGroupNote('x'.repeat(300))?.length, 140)
  assert.equal(cleanGroupNote('   '), null)
  assert.deepEqual(sortGroups([{ id: 1, name: 'Kent', weekday: 'tuesday' }, { id: 2, name: 'Teens', weekday: 'friday' }, { id: 3, name: 'Federal Way', weekday: 'tuesday' }])
    .map(group => group.name), ['Federal Way', 'Kent', 'Teens'])
})

test('a visit request needs a name and an email or phone, and the email to leaders is escaped and bilingual', () => {
  assert.match(String(normalizeVisitRequest({ contact: 'a@b.co' })), /name/)
  assert.match(String(normalizeVisitRequest({ name: 'Anna', contact: 'call me' })), /email address or a phone/)
  assert.deepEqual(normalizeVisitRequest({ name: '  Anna  K ', contact: ' (206) 555-0100 ', message: '', language: 'ru' }),
    { name: 'Anna K', contact: '(206) 555-0100', message: null, language: 'ru' })
  const content = visitRequestContent({ churchName: 'Church', groupName: 'Tacoma <b>', weekdayIndex: 2,
    request: { name: 'Anna <script>', contact: 'anna@example.invalid', message: 'Can I bring my kids?', language: 'en' } })
  assert.match(content.subject, /Хотят прийти в группу Tacoma <b> \/ Visit request: Tacoma <b>/)
  assert.match(content.text, /Anna <script> would like to visit your Tuesday home group/)
  assert.match(content.text, /Anna <script> хочет прийти/)
  assert.doesNotMatch(content.html, /<script>|<b>/)
})

test('the migration is registered after the calendar leaders change and every row goes with its church and group', () => {
  const names = migrations.map(migration => migration.name)
  assert.equal(names.indexOf('20261130_130000_home_groups'), names.indexOf('20261130_120000_calendar_monthly_leaders') + 1)
  const migration = readFileSync(new URL('../src/migrations/20261130_130000_home_groups.ts', import.meta.url), 'utf8')
  assert.equal(migration.match(/REFERENCES "communities"\("id"\) ON DELETE CASCADE/g)?.length, 2)
  assert.match(migration, /"group_id" integer NOT NULL REFERENCES "home_groups"\("id"\) ON DELETE CASCADE/)
  assert.match(migration, /CREATE UNIQUE INDEX "home_group_weeks_group_date_idx"/)
})
