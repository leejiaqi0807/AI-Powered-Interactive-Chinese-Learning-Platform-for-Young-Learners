import { once } from 'node:events'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'

import { E2E_FRONTEND_PORT, E2E_SMTP_PORT } from './accounts'
import { expect, requireFixture } from './support'

// A receiving mailbox for the application's SimpleMailMessage transport. No forwarding or disk storage.
export const inbox: { to: string; body: string }[] = []

function messageBody(raw: string) {
  const separator = raw.indexOf('\n\n')
  const headers = raw.slice(0, separator)
  const body = raw.slice(separator + 2)
  if (/^Content-Transfer-Encoding:\s*base64/im.test(headers)) return Buffer.from(body, 'base64').toString()
  if (/^Content-Transfer-Encoding:\s*quoted-printable/im.test(headers)) {
    // A soft line break can split a multi-byte character or even the emailed link.
    const bytes = body
      .replace(/=\n/g, '')
      .replace(/=([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    return Buffer.from(bytes, 'latin1').toString('utf8')
  }
  return body
}

export const mailbox = createServer((socket) => {
  let to = ''
  let message: string[] | null = null
  socket.write('220 localhost ready\r\n')
  createInterface({ input: socket, crlfDelay: Infinity }).on('line', (line) => {
    if (message) {
      if (line !== '.') {
        message.push(line.replace(/^\.\./, '.'))
        return
      }
      inbox.push({ to, body: messageBody(message.join('\n')) })
      message = null
    } else if (line.startsWith('RCPT TO:')) {
      to = line.match(/<(.+)>/)?.[1] ?? ''
    } else if (line === 'DATA') {
      message = []
      socket.write('354 send message\r\n')
      return
    } else if (line === 'QUIT') {
      socket.end('221 bye\r\n')
      return
    }
    socket.write('250 OK\r\n')
  })
})

export async function startMailbox() {
  mailbox.listen(E2E_SMTP_PORT, '127.0.0.1')
  await once(mailbox, 'listening')
}

export async function nextMail(to: string) {
  const nextIndex = () => inbox.findIndex((mail) => mail.to === to)
  await expect.poll(nextIndex).toBeGreaterThanOrEqual(0)
  const [mail] = inbox.splice(nextIndex(), 1)
  return requireFixture(mail, 'local email').body
}

export async function nextLink(to: string, path: string) {
  const body = await nextMail(to)
  const prefix = 'http://127.0.0.1:' + E2E_FRONTEND_PORT + '/' + path + '?'
  const link = body.split(/\s+/).find((word) => word.startsWith(prefix))
  if (!link) throw new Error('Missing local ' + path + ' link')
  return link
}
