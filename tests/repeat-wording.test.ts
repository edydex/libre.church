import assert from 'node:assert/strict'
import test from 'node:test'
import { eventOccurrences, listedAsRecurring } from '../packages/calendar-core/index.js'
import { monthlyPatternLabel, nextDates, patternFits, repeatSummary } from '../src/lib/repeatWording.ts'

test('monthly choices are named from the first date, in English and Russian', () => {
  // Saturday, December 5, 2026: the first Saturday, and not the last one.
  assert.equal(monthlyPatternLabel('2026-12-05', 'weekday', 'en'), 'The first Saturday')
  assert.equal(monthlyPatternLabel('2026-12-05', 'date', 'en'), 'The 5th of each month')
  assert.equal(monthlyPatternLabel('2026-12-28', 'last-weekday', 'en'), 'The last Monday')
  assert.equal(monthlyPatternLabel('2026-12-22', 'date', 'en'), 'The 22nd of each month')
  assert.equal(monthlyPatternLabel('2026-12-11', 'date', 'en'), 'The 11th of each month')
  assert.equal(monthlyPatternLabel('2026-12-05', 'weekday', 'ru'), 'Первая суббота месяца')
  assert.equal(monthlyPatternLabel('2026-12-06', 'weekday', 'ru'), 'Первое воскресенье месяца')
  assert.equal(monthlyPatternLabel('2026-12-15', 'weekday', 'ru'), 'Третий вторник месяца')
  assert.equal(monthlyPatternLabel('2026-12-30', 'last-weekday', 'ru'), 'Последняя среда месяца')
  assert.equal(monthlyPatternLabel('2026-12-05', 'date', 'ru'), '5-е число каждого месяца')
  assert.deepEqual(['date', 'weekday', 'last-weekday'].map(pattern => patternFits('2026-12-05', pattern as any)), [true, true, false])
  assert.deepEqual(['date', 'weekday', 'last-weekday'].map(pattern => patternFits('2026-12-29', pattern as any)), [true, false, true], 'a fifth Tuesday is only "the last"')
})

test('the summary says how often, not how many times', () => {
  const first = { startDate: '2026-12-05', recurrence: 'monthly', pattern: 'weekday' as const }
  assert.equal(repeatSummary({ ...first, interval: 1 }, 'en'), 'Repeats every month, on the first Saturday.')
  assert.equal(repeatSummary({ ...first, interval: 5 }, 'en'), 'Repeats every 5 months, on the first Saturday.')
  assert.equal(repeatSummary({ ...first, interval: 1, pattern: 'date' }, 'en'), 'Repeats every month, on the 5th.')
  assert.equal(repeatSummary({ ...first, recurrence: 'weekly', interval: 2 }, 'en'), 'Repeats every 2 weeks, on Saturday.')
  assert.equal(repeatSummary({ ...first, interval: 1 }, 'ru'), 'Повторяется каждый месяц, в первую субботу месяца.')
  assert.equal(repeatSummary({ ...first, interval: 5 }, 'ru'), 'Повторяется раз в 5 мес., в первую субботу месяца.')
  assert.equal(repeatSummary({ ...first, recurrence: 'weekly', interval: 1 }, 'ru'), 'Повторяется каждую неделю, по субботам.')
  assert.equal(repeatSummary({ ...first, recurrence: 'none', interval: 1 }, 'en'), '')
})

test('the next dates are the ones the calendar will show, including how far apart they are', () => {
  const bibleSchool = { startsAt: '2026-12-05T17:45:00.000Z', endsAt: '2026-12-05T21:00:00.000Z', timeZone: 'America/Los_Angeles',
    recurrence: 'monthly', monthlyPattern: 'weekday', repeatInterval: 1 }
  assert.deepEqual(nextDates(bibleSchool, '2026-12-02').map(item => item.date), ['2026-12-05', '2027-01-02', '2027-02-06', '2027-03-06'])
  assert.deepEqual(nextDates({ ...bibleSchool, repeatInterval: 5 }, '2026-12-02').map(item => item.date), ['2026-12-05', '2027-05-01', '2027-10-02', '2028-03-04'])
  assert.deepEqual(nextDates({ ...bibleSchool, repeatUntil: '2027-01-31' }, '2026-12-02').map(item => item.date), ['2026-12-05', '2027-01-02'])
  const skipped = nextDates({ ...bibleSchool, exceptions: [{ date: '2027-01-02', cancelled: true }] }, '2026-12-02')
  assert.deepEqual(skipped.map(item => [item.date, Boolean(item.cancelled)]).slice(0, 2), [['2026-12-05', false], ['2027-01-02', true]], 'cancelled dates are shown as cancelled')
  assert.deepEqual(nextDates(bibleSchool, '2027-02-10').map(item => item.date)[0], '2027-03-06', 'from today on')
  // Three-day camp every month: each date once even though it spans the windows' edges.
  const camp = { startsAt: '2027-01-29T17:00:00.000Z', endsAt: '2027-01-31T19:00:00.000Z', timeZone: 'UTC', recurrence: 'monthly', monthlyPattern: 'date', repeatInterval: 1 }
  const dates = nextDates(camp, '2027-01-01', 6).map(item => item.date)
  assert.equal(new Set(dates).size, dates.length)
})

test('a repeating event can be listed with the one-time events without stopping it repeating', () => {
  assert.equal(listedAsRecurring({ recurring: true }), true)
  assert.equal(listedAsRecurring({ recurring: true, showWithEvents: true }), false)
  assert.equal(listedAsRecurring({ recurring: false, showWithEvents: false }), false)
  assert.equal(listedAsRecurring(null), false)
})

test('a date given its own page is skipped by the series everywhere, even where cancelled dates are shown', () => {
  const series = { id: 1, startsAt: '2026-12-06T18:00:00.000Z', endsAt: '2026-12-06T19:00:00.000Z', timeZone: 'America/Los_Angeles', recurrence: 'weekly',
    exceptions: [{ date: '2026-12-13', separateEvent: 9 }, { date: '2026-12-20', cancelled: true }] }
  const dates = (options = {}) => eventOccurrences(series, '2026-12-01', '2026-12-31', options).map(item => item.date)
  assert.deepEqual(dates(), ['2026-12-06', '2026-12-27'])
  assert.deepEqual(dates({ includeCancelled: true }), ['2026-12-06', '2026-12-20', '2026-12-27'])
})
