'use client'

import { SetStepNav } from '@payloadcms/ui'
import Link from 'next/link'
import { useMemo, useState } from 'react'
import {
  buildSongReport, countedByDefault, isCounted, repeatedServices, reportDate, songReportCsv, songTitle, weeksWithoutSongs,
  type CountChoices, type ReportRow, type ReportService,
} from '../lib/songReport'
import type { SongReportData } from '../lib/songReportData'
import { useWorkspaceText } from './useWorkspaceText'

const RIGHTS_LABELS: Record<string, string> = {
  'needs-review': 'Needs review', 'metadata-only': 'Listing only', licensed: 'Covered by our church license',
  'permission-granted': 'Direct permission received', 'community-translation': 'Community translation', mixed: 'Mixed',
}

export default function SongReportClient({ data, initialChoices, churchName, licenseNumber }: {
  data: SongReportData | null; initialChoices: CountChoices; churchName: string; licenseNumber: string
}) {
  const t = useWorkspaceText()
  const [choices, setChoices] = useState(initialChoices)
  // A service without songs changes no count; its week shows up under the weeks without songs.
  const services = useMemo(() => (data?.services ?? []).filter(service => service.songs.length), [data])
  const counted = useMemo(() => services.filter(service => isCounted(service, choices)), [services, choices])
  const report = useMemo(() => buildSongReport(counted, data?.songs ?? []), [counted, data])
  const repeats = useMemo(() => repeatedServices(counted), [counted])

  if (!data) return <section className="heritage-people heritage-song-report">
    <SetStepNav nav={[{ label: t('Song report') }]} />
    <h1>{t('Song report')}</h1>
    <p>{t('Set up the church before opening the song report.')}</p>
  </section>

  const date = (value: string, options: Intl.DateTimeFormatOptions) => reportDate(value, t.language, options)
  const longDate = (value: string) => date(value, { month: 'long', day: 'numeric', year: 'numeric' })
  const shortDate = (value: string) => date(value, { month: 'short', day: 'numeric', ...(data.from.slice(0, 4) === data.to.slice(0, 4) ? {} : { year: 'numeric' }) })
  const weekdayDate = (value: string) => date(value, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
  const period = `${longDate(data.from)} – ${longDate(data.to)}`
  const gaps = data.firstService ? weeksWithoutSongs(counted, data.from > data.firstService ? data.from : data.firstService, data.to) : []

  const toggle = (service: ReportService, include: boolean) => {
    const without = (ids: number[]) => ids.filter(id => id !== service.id)
    const next = { on: without(choices.on), off: without(choices.off) }
    if (include !== countedByDefault(service)) (include ? next.on : next.off).push(service.id)
    setChoices(next)
    // Kept in the address, so a refresh, a bookmark or a shared link shows the same report.
    const url = new URL(window.location.href)
    for (const key of ['on', 'off'] as const) {
      if (next[key].length) url.searchParams.set(key, next[key].join(','))
      else url.searchParams.delete(key)
    }
    window.history.replaceState(null, '', url)
  }

  const download = () => {
    const blob = new Blob([songReportCsv(report, {
      number: t('CCLI song number'), title: t('Title'), authors: t('Authors'), digital: 'Digital', print: 'Print', record: 'Record', translate: 'Translate',
      dates: t('Dates'), note: t('Note'), noNumber: t('No CCLI number'), notInLibrary: t('Not in the song library'),
    })], { type: 'text/csv;charset=utf-8' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `song-report-${data.from}-${data.to}.csv`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }

  const songNames = (row: ReportRow) => <>
    {row.songs.map(song => <Link key={song.id} href={`/admin/collections/songs/${song.id}`}>{songTitle(song) || t('Song')}</Link>)}
    <small className="heritage-song-report__dates">{row.dates.map(shortDate).join(', ')}
      {row.datesByTitle.length > 0 && ` · ${t('found by its title: {dates}', { dates: row.datesByTitle.map(shortDate).join(', ') })}`}</small>
  </>
  const authors = (row: ReportRow) => (row.songs.find(song => song.authors.length)?.authors ?? []).join(', ')
  const nothing = !report.numbered.length && !report.unnumbered.length && !report.unknown.length && !report.publicDomain.length

  return <section className="heritage-people heritage-song-report">
    <SetStepNav nav={[{ label: t('Song library'), url: '/admin/collections/songs' }, { label: t('Song report') }]} />
    <div className="heritage-people__heading">
      <div>
        <h1>{t('Song report')}</h1>
        <p className="heritage-song-report__screen">{t('How many days each song was in your services, for the report CCLI asks churches for. You type the numbers into CCLI’s website; nothing is sent from here.')}
          {licenseNumber && ` ${t('CCLI license {number}', { number: licenseNumber })}.`}</p>
        <p className="heritage-song-report__paper">{[churchName, licenseNumber && t('CCLI license {number}', { number: licenseNumber }), period].filter(Boolean).join(' · ')}</p>
      </div>
    </div>

    <form className="heritage-people__filters heritage-song-report__screen" method="get" action="/admin/song-report" key={`${data.from} ${data.to}`}>
      <label>{t('From')}<input type="date" name="from" defaultValue={data.from} max={data.today} required /></label>
      <label>{t('To')}<input type="date" name="to" defaultValue={data.to} max={data.today} required /></label>
      {choices.on.length > 0 && <input type="hidden" name="on" value={choices.on.join(',')} />}
      {choices.off.length > 0 && <input type="hidden" name="off" value={choices.off.join(',')} />}
      <button type="submit" className="heritage-song-report__button">{t('Show these dates')}</button>
      <button type="button" className="heritage-song-report__button" onClick={() => window.print()} disabled={nothing}>{t('Print')}</button>
      <button type="button" className="heritage-song-report__button" onClick={download} disabled={nothing}>{t('Download spreadsheet (CSV)')}</button>
    </form>

    <div className="heritage-song-report__screen heritage-song-report__services">
      <h2>{t('Services with songs: {counted} of {total} counted', { counted: counted.length, total: services.length })}</h2>
      <p>{t('A song counts once a day, on each day up to today that a saved service has its words. Untick a service that was a rehearsal or didn’t happen. Archived and cancelled services start unticked.')}</p>
      {data.firstService && data.from < data.firstService && <p>{t('The first service saved here is {date}. Songs before then can’t be counted.', { date: longDate(data.firstService) })}</p>}
      {gaps.length > 0 && <p>{t('No songs were found in the weeks starting {dates}. Add songs from those weeks by hand.', { dates: gaps.map(shortDate).join(', ') })}</p>}
      {[...repeats].map(([id, earlier]) => {
        const service = services.find(item => item.id === id)!
        return <p key={id} className="heritage-song-report__check">{t('{date} has the same songs as {earlier}. Is it one service saved twice?', { date: weekdayDate(service.date), earlier: weekdayDate(earlier) })}
          <button type="button" className="heritage-song-report__button" onClick={() => toggle(service, false)}>{t('Don’t count {date}', { date: shortDate(service.date) })}</button></p>
      })}
      {services.length > 0 && <details>
        <summary>{t('Choose services')}</summary>
        <ul>{services.map(service => <li key={service.id}>
          <label><input type="checkbox" checked={isCounted(service, choices)} onChange={event => toggle(service, event.target.checked)} />
            <span>{weekdayDate(service.date)}</span></label>
          <a href={`/admin/plan-service?service=${encodeURIComponent(service.syncId)}`}>{service.title}</a>
          <small>{[t('Songs: {count}', { count: service.songs.length }), service.status === 'archived' && t('Archived'), service.status === 'cancelled' && t('Cancelled')].filter(Boolean).join(' · ')}</small>
        </li>)}</ul>
      </details>}
    </div>

    {nothing && <p>{t('No songs in the services on these dates.')}</p>}

    {report.numbered.length > 0 && <>
      <h2>{t('Songs to report ({count})', { count: report.numbered.length })}</h2>
      <p className="heritage-song-report__screen">{t('Digital is lyrics shown on a screen, counted from your services. Print, Record and Translate are for copies on paper, recordings and your own translations. Services don’t show those, so they are blank for you to fill in.')}</p>
      <div className="heritage-people__table"><table>
        <thead><tr><th>{t('CCLI song number')}</th><th>{t('Title')}</th><th>{t('Authors')}</th>
          <th className="heritage-song-report__count">Digital</th><th className="heritage-song-report__count">Print</th><th className="heritage-song-report__count">Record</th><th className="heritage-song-report__count">Translate</th></tr></thead>
        <tbody>{report.numbered.map(row => <tr key={row.key}>
          <td className="heritage-song-report__number">{row.ccliNumber}</td><td>{songNames(row)}</td><td>{authors(row)}</td>
          <td className="heritage-song-report__count">{row.dates.length}</td><td /><td /><td />
        </tr>)}</tbody>
      </table></div>
    </>}

    {report.unnumbered.length > 0 && <>
      <h2>{t('Songs without a CCLI number ({count})', { count: report.unnumbered.length })}</h2>
      <p className="heritage-song-report__screen">{t('Open the song, then More → Source & permission notes. Fill in its CCLI song number, or mark it Public domain, and it moves out of this list. Some songs aren’t in CCLI’s catalog and have no number.')}</p>
      <div className="heritage-people__table"><table>
        <thead><tr><th>{t('Title')}</th><th>{t('Authors')}</th><th className="heritage-song-report__screen">{t('In the library')}</th><th className="heritage-song-report__count">{t('Days')}</th></tr></thead>
        <tbody>{report.unnumbered.map(row => <tr key={row.key}>
          <td>{songNames(row)}</td><td>{authors(row)}</td><td className="heritage-song-report__screen">{t(RIGHTS_LABELS[row.songs[0].rightsStatus] || 'Needs review')}</td>
          <td className="heritage-song-report__count">{row.dates.length}</td>
        </tr>)}</tbody>
      </table></div>
    </>}

    {report.unknown.length > 0 && <>
      <h2>{t('Not in the song library ({count})', { count: report.unknown.length })}</h2>
      <p className="heritage-song-report__screen">{t('These were typed or pasted into a service. Add each one to the library under the same title and it will be counted with the others.')}</p>
      <div className="heritage-people__table"><table>
        <thead><tr><th>{t('Title')}</th><th className="heritage-song-report__count">{t('Days')}</th></tr></thead>
        <tbody>{report.unknown.map(song => <tr key={song.title}>
          <td>{song.title}<small className="heritage-song-report__dates">{song.dates.map(shortDate).join(', ')}</small></td>
          <td className="heritage-song-report__count">{song.dates.length}</td>
        </tr>)}</tbody>
      </table></div>
    </>}

    {report.publicDomain.length > 0 && <div className="heritage-song-report__screen">
      <h2>{t('Public domain, not reported ({count})', { count: report.publicDomain.length })}</h2>
      <ul className="heritage-song-report__plain">{report.publicDomain.map(row => <li key={row.key}>{songNames(row)}</li>)}</ul>
    </div>}
  </section>
}
