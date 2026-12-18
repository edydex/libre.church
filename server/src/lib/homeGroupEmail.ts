import { escapeEmailHTML } from './workspaceLanguage'
import type { VisitRequest } from './homeGroups'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** A visit request for a group's leaders, in Russian and English (leaders read either). */
export function visitRequestContent(options: { churchName: string; groupName: string; weekdayIndex: number; request: VisitRequest }) {
  const { churchName, groupName, request } = options
  const e = escapeEmailHTML
  const en = [`${request.name} would like to visit your ${DAYS[options.weekdayIndex] || ''} home group (${groupName}).`,
    `How to reach them: ${request.contact}`, ...(request.message ? [`Their message: ${request.message}`] : []),
    'Please get in touch with them. They found your group on the church website.']
  const ru = [`${request.name} хочет прийти в вашу домашнюю группу (${groupName}).`,
    `Как связаться: ${request.contact}`, ...(request.message ? [`Сообщение: ${request.message}`] : []),
    'Пожалуйста, свяжитесь с этим человеком. Он нашёл вашу группу на сайте церкви.']
  const subject = `Хотят прийти в группу ${groupName} / Visit request: ${groupName}`
  const text = [...ru, '', '—', '', ...en, '', churchName].join('\n')
  const html = `<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;line-height:1.5;color:#17251f;max-width:560px">
${ru.map(line => `<p>${e(line)}</p>`).join('')}<hr style="border:0;border-top:1px solid #dedfd8;margin:20px 0">
${en.map(line => `<p>${e(line)}</p>`).join('')}<p style="color:#65716b;font-size:13px">${e(churchName)}</p></div>`
  return { subject, text, html }
}
