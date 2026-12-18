'use client'

import { useField } from '@payloadcms/ui'
import type { TextFieldClientProps } from 'payload'
import { useEffect, useState } from 'react'
import { zeffyForm } from '../../packages/calendar-core/index.js'
import { formatMoney } from '../lib/eventRegistration'
import { suggestedCashRateIds } from '../lib/zeffyRates'
import { useWorkspaceText } from './useWorkspaceText'

type Campaign = { id: string; title: string; url: string | null; type: string | null; archived: boolean }
type Rate = { id: string; title: string; amount: number; currency: string; addOn: boolean }

async function getJson(path: string) {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store' })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error || 'Zeffy is not available right now.')
  return result
}

// An event's Zeffy form: pick one of the church's forms (or paste a link), and mark
// which ticket types are paid another way (cash, check, Zelle). Orders then land in Sign-ups.
export default function ZeffyFormField({ path, readOnly }: TextFieldClientProps) {
  const t = useWorkspaceText()
  const { value: url, setValue: setUrl } = useField<string | null>({ path })
  const { value: campaignId, setValue: setCampaignId } = useField<string | null>({ path: 'zeffyCampaignId' })
  const { value: cashIds, setValue: setCashIds } = useField<string[] | null>({ path: 'zeffyCashRateIds' })
  const [draft, setDraft] = useState(url || '')
  const [problem, setProblem] = useState('')
  const [connected, setConnected] = useState<boolean | null>(null)
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const [loadedRates, setLoadedRates] = useState<{ campaignId: string; rates: Rate[] } | null>(null)
  const [notice, setNotice] = useState('')
  const [autoTicked, setAutoTicked] = useState(false)
  const form = zeffyForm(url)

  useEffect(() => { setDraft(url || '') }, [url])
  useEffect(() => {
    let active = true
    getJson('/api/community/zeffy/campaigns')
      .then(result => { if (active) { setConnected(Boolean(result.connected)); setCampaigns(result.campaigns || []) } })
      // Connected, but Zeffy refused or is down: say why, not "connect Zeffy".
      .catch(reason => { if (active) { setConnected(null); setNotice(reason.message) } })
    return () => { active = false }
  }, [])
  // A pasted link is matched to the church's Zeffy form once the list is loaded.
  useEffect(() => {
    const slug = zeffyForm(url)?.slug
    if (!slug || campaignId) return
    const match = campaigns.find(campaign => zeffyForm(campaign.url)?.slug === slug)
    if (match) setCampaignId(match.id)
  }, [campaigns, url, campaignId, setCampaignId])
  useEffect(() => {
    if (!connected || !campaignId) { setLoadedRates(null); return undefined }
    let active = true
    getJson(`/api/community/zeffy/campaigns/${encodeURIComponent(campaignId)}`)
      .then(result => { if (active) setLoadedRates({ campaignId, rates: result.rates || [] }) })
      .catch(reason => { if (active) { setLoadedRates(null); setNotice(reason.message) } })
    return () => { active = false }
  }, [connected, campaignId])

  // Only the chosen form's ticket types, never the previous form's while the new ones load.
  const rates = loadedRates && loadedRates.campaignId === campaignId ? loadedRates.rates : null
  // Nobody has chosen yet (null, not an empty list): tick free "cash / check / Zelle" types for them.
  // The server applies the same rule until the event is saved, so orders are right either way.
  useEffect(() => {
    if (readOnly || !rates || cashIds != null) return
    const suggested = suggestedCashRateIds(rates)
    if (suggested.length) { setCashIds(suggested); setAutoTicked(true) }
  }, [rates, cashIds, readOnly, setCashIds])

  const apply = (text: string) => {
    setProblem('')
    if (!text.trim()) { setUrl(null); setCampaignId(null); setCashIds(null); return }
    const next = zeffyForm(text)
    if (!next) { setProblem(t('Paste a link to a Zeffy form (https://www.zeffy.com/…) or its embed code.')); return }
    setDraft(next.url)
    if (next.url !== url) { setUrl(next.url); setCampaignId(null); setCashIds(null) }
  }
  const choose = (id: string) => {
    if (!id) { apply(''); return }
    const campaign = campaigns.find(item => item.id === id)
    if (!campaign?.url) return
    setProblem(''); setDraft(campaign.url); setUrl(campaign.url); setCampaignId(campaign.id); setCashIds(null)
  }
  const toggleCash = (rateId: string, on: boolean) => {
    const next = new Set(Array.isArray(cashIds) ? cashIds : [])
    if (on) next.add(rateId); else next.delete(rateId)
    // An empty list means "none of them", so the automatic choice does not come back.
    setCashIds([...next]); setAutoTicked(false)
  }
  const choices = campaigns.filter(campaign => campaign.url && (!campaign.archived || campaign.id === campaignId))

  return <div className="field-type heritage-registration-settings heritage-zeffy">
    <h3>{t('Zeffy sign-up and payment form')}</h3>
    <p className="heritage-registration-settings__hint">
      {t('People sign up and pay by card inside the Zeffy form on this event’s page. Each order appears under Sign-ups with its tickets and names.')}
    </p>
    <div className="heritage-registration-settings__body">
      {connected && choices.length > 0 && <label>{t('Choose one of your Zeffy forms')}
        <select disabled={readOnly} value={campaignId && choices.some(item => item.id === campaignId) ? campaignId : ''} onChange={event => choose(event.target.value)}>
          <option value="">{t('None')}</option>
          {choices.map(campaign => <option key={campaign.id} value={campaign.id}>{campaign.title}</option>)}
        </select>
      </label>}
      <label>{connected && choices.length ? t('…or paste a Zeffy link or embed code') : t('Zeffy link or embed code')}
        <input disabled={readOnly} value={draft} placeholder="https://www.zeffy.com/en-US/ticketing/…" onChange={event => setDraft(event.target.value)}
          onBlur={event => apply(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); apply(draft) } }} />
      </label>
      {problem && <p role="alert" className="heritage-registration-settings__error">{problem}</p>}
      {form && <p className="heritage-registration-settings__hint">
        <a href={form.url} target="_blank" rel="noopener noreferrer">{t('Open this form on Zeffy')} ↗</a>
        {!form.embedUrl && ` · ${t('Zeffy cannot show this kind of form inside a page, so the event page links to it instead.')}`}
      </p>}
      {form && connected && rates && rates.some(rate => !rate.addOn) && <fieldset className="heritage-registration-settings__body">
        <h4>{t('Paid outside Zeffy')}</h4>
        <p className="heritage-registration-settings__hint">{t('Tick the ticket types people pay for another way, such as cash, check or Zelle. Those sign-ups stay unpaid until you tick Paid; card orders arrive already paid.')}</p>
        {rates.filter(rate => !rate.addOn).map(rate => <label key={rate.id} className="heritage-registration-settings__inline">
          <input type="checkbox" disabled={readOnly} checked={Array.isArray(cashIds) && cashIds.includes(rate.id)} onChange={event => toggleCash(rate.id, event.target.checked)} />
          {rate.title} · {rate.amount ? formatMoney(rate.amount, rate.currency) : t('Free')}
        </label>)}
        {autoTicked && <p className="heritage-registration-settings__hint">{t('Ticked automatically because the name mentions cash, check or Zelle. Untick it if people pay for it on Zeffy, then save the event.')}</p>}
      </fieldset>}
      {form && connected && !campaignId && <p className="heritage-registration-settings__hint">{t('This link is not one of the church’s Zeffy forms yet. Orders are matched to this event when the first one arrives.')}</p>}
      {form && connected === false && <p className="heritage-registration-settings__hint">{t('To bring Zeffy orders into Sign-ups automatically, connect Zeffy in Church settings.')}</p>}
      {notice && <p className="heritage-registration-settings__hint">{notice}</p>}
    </div>
  </div>
}
