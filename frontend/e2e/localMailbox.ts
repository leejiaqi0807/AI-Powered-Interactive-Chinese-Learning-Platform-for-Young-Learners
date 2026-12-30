import { once } from 'node:events'
import { createServer, type Socket } from 'node:net'
import { createInterface } from 'node:readline'

import { E2E_FRONTEND_URL, E2E_SMTP_PORT } from './accounts'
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

async function listen() {
  mailbox.listen(E2E_SMTP_PORT, '127.0.0.1')
  await once(mailbox, 'listening')
}

/** Start a fresh suite even when this Playwright worker previously hosted another mailbox. */
export function startMailbox() {
  inbox.length = 0
  return listen()
}

/** Interrupt delivery within a suite without dropping messages that are already in its inbox. */
export async function whileMailboxOffline(run: () => Promise<void>) {
  await new Promise<void>((resolve) => {
    mailbox.close(() => resolve())
  })
  try {
    await run()
  } finally {
    await listen()
  }
}

/** The caller resumes or closes the connection once another screen has seen the pending attempt. */
export function pauseNextDelivery() {
  return new Promise<Socket>((resolve) => {
    mailbox.once('connection', (socket) => {
      socket.pause()
      resolve(socket)
    })
  })
}

export async function nextMail(to: string) {
  const nextIndex = () => inbox.findIndex((mail) => mail.to === to)
  await expect.poll(nextIndex).toBeGreaterThanOrEqual(0)
  const [mail] = inbox.splice(nextIndex(), 1)
  return requireFixture(mail, 'local email').body
}

type AccountPath = 'confirm-email' | 'reset-password'

export function localLink(body: string, path: AccountPath | 'help') {
  const prefix = E2E_FRONTEND_URL + '/' + path + '?'
  const links = body.split(/\s+/).filter((word) => word.startsWith(prefix))
  if (links.length !== 1) throw new Error('Expected one local ' + path + ' link')
  return links[0]!
}

export async function nextLink(to: string, path: AccountPath) {
  return localLink(await nextMail(to), path)
}
