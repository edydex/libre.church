// The practice church's post office: a small mail server that accepts everything the church server
// sends and keeps it. Nothing is ever passed on.
import net from 'node:net'

const decodeWord = text => text.replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, charset, kind, body) =>
  (kind.toLowerCase() === 'b' ? Buffer.from(body, 'base64') : Buffer.from(body.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (_all, hex) => String.fromCharCode(parseInt(hex, 16))), 'latin1')).toString('utf8'))

/** Header lines (folded ones joined) and the rest. */
function split(part) {
  const end = part.indexOf('\r\n\r\n')
  const head = (end < 0 ? part : part.slice(0, end)).replace(/\r\n[ \t]+/g, ' ')
  const headers = Object.fromEntries(head.split('\r\n').flatMap(line => { const at = line.indexOf(':'); return at > 0 ? [[line.slice(0, at).toLowerCase(), line.slice(at + 1).trim()]] : [] }))
  return { headers, body: end < 0 ? '' : part.slice(end + 4) }
}
function decodeBody(body, encoding = '') {
  if (/base64/i.test(encoding)) return Buffer.from(body, 'base64').toString('utf8')
  if (/quoted-printable/i.test(encoding)) return Buffer.from(body.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))), 'latin1').toString('utf8')
  return Buffer.from(body, 'latin1').toString('utf8')
}
/** The words and the HTML of a message, wherever they sit in it. */
export function readMessage(raw) {
  const found = { text: '', html: '' }
  const visit = part => {
    const { headers, body } = split(part), type = headers['content-type'] || 'text/plain'
    const boundary = /boundary="?([^";]+)"?/i.exec(type)?.[1]
    if (boundary) { for (const piece of body.split(`--${boundary}`).slice(1)) if (!piece.startsWith('--')) visit(piece.replace(/^\r\n/, '')) }
    else if (/^text\/html/i.test(type)) found.html ||= decodeBody(body, headers['content-transfer-encoding'])
    else if (/^text\/plain/i.test(type)) found.text ||= decodeBody(body, headers['content-transfer-encoding'])
  }
  visit(raw)
  const { headers } = split(raw)
  return { ...found, subject: decodeWord(headers.subject || ''), sender: decodeWord(headers.from || '') }
}

export function startMailServer({ port, onMessage }) {
  const server = net.createServer(socket => {
    let pending = '', recipients = [], reading = false
    socket.setEncoding('latin1')
    const say = line => socket.write(`${line}\r\n`)
    say('220 practice post office')
    socket.on('error', () => {})
    socket.on('data', async chunk => {
      pending += chunk
      for (;;) {
        if (reading) {
          const end = pending.indexOf('\r\n.\r\n')
          if (end < 0) return
          const raw = pending.slice(0, end).replace(/\r\n\.\./g, '\r\n.'), to = recipients
          pending = pending.slice(end + 5); reading = false; recipients = []
          await onMessage({ to, ...readMessage(raw) }).then(() => say('250 kept'), () => say('451 could not keep it'))
          continue
        }
        const end = pending.indexOf('\r\n')
        if (end < 0) return
        const line = pending.slice(0, end), verb = line.slice(0, 4).toUpperCase()
        pending = pending.slice(end + 2)
        if (verb === 'EHLO' || verb === 'HELO') { say('250-practice'); say('250 8BITMIME') }
        else if (verb === 'RCPT') { recipients.push((/<([^>]*)>/.exec(line)?.[1] || '').toLowerCase()); say('250 ok') }
        else if (verb === 'DATA') { reading = true; say('354 go on') }
        else if (verb === 'QUIT') { say('221 bye'); socket.end(); return }
        else if (verb === 'MAIL' || verb === 'RSET' || verb === 'NOOP') { if (verb !== 'NOOP') recipients = []; say('250 ok') }
        else say('502 not here')
      }
    })
  })
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => resolve(server)) })
}
