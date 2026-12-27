import type { Payload } from 'payload'
import { registrationEmailEnabled } from './eventRegistrationEmail'
import { madeUpAddress } from './eventTeams'
import { escapeEmailHTML } from './workspaceLanguage'

// An organizer's or team leader's email to families. Each family gets its own copy (nobody sees the
// others' addresses), and answers go to the person who wrote it.
const TEXT: Record<string, { due: string; footer: string }> = {
  en: { due: 'Amount due: {amount}. Your reference: {reference}.', footer: '{sender} sent this about {event}. Reply to this email to answer {sender}.' },
  ru: { due: 'К оплате: {amount}. Ваш номер: {reference}.', footer: 'Это письмо о событии «{event}» отправил(а) {sender}. Чтобы ответить, просто ответьте на это письмо.' },
}
const fill = (template: string, values: Record<string, string>) => template.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match)

export type EventMessage = {
  subject: string; body: string; senderName: string; replyTo: string; eventTitle: string; churchName: string
}
export type MessageRecipient = { email: string; language: string; due?: { amount: string; reference: string } | null }

export function eventMessageContent(message: EventMessage, to: MessageRecipient) {
  const text = TEXT[to.language.slice(0, 2)] || TEXT.en
  const e = escapeEmailHTML
  const due = to.due ? fill(text.due, to.due) : ''
  const footer = fill(text.footer, { sender: message.senderName, event: message.eventTitle })
  return {
    subject: message.subject,
    text: [message.body, ...(due ? ['', due] : []), '', footer, message.churchName].join('\n'),
    html: `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;line-height:1.5;color:#17251f;max-width:560px">
<div style="white-space:pre-wrap">${e(message.body)}</div>${due ? `\n<p><strong>${e(due)}</strong></p>` : ''}
<p style="color:#65716b;font-size:13px">${e(footer)}<br>${e(message.churchName)}</p></div>`,
  }
}

/**
 * Sends the copies one after another, telling `progress` after each. A made-up address counts as not
 * sent. Never throws: one bad address must not stop the rest.
 */
export async function deliverEventMessage(payload: Payload, message: EventMessage, recipients: MessageRecipient[],
  progress: (sent: number, failed: number, finished: boolean) => Promise<void>, { gapMs = 600 }: { gapMs?: number } = {}) {
  let sent = 0, failed = 0
  for (const [index, to] of recipients.entries()) {
    try {
      if (!registrationEmailEnabled() || madeUpAddress(to.email)) throw new Error('not deliverable')
      // The mail service takes about two messages a second.
      if (index > 0 && gapMs) await new Promise(resolve => setTimeout(resolve, gapMs))
      await payload.sendEmail({ to: to.email, replyTo: message.replyTo, ...eventMessageContent(message, to) })
      sent++
    } catch (error) {
      failed++
      if ((error as Error)?.message !== 'not deliverable') payload.logger.error({ err: error }, 'Event message email failed')
    }
    await progress(sent, failed, index === recipients.length - 1).catch(error => payload.logger.error({ err: error }, 'Event message progress failed'))
  }
}
