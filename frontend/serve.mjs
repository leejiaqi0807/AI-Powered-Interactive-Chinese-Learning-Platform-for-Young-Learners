import { readFileSync, readdirSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { extname, join } from 'node:path'

const host = '127.0.0.1'
const port = 5175
const dist = join(import.meta.dirname, 'dist')
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
}

// Only serve the files in the local production build. No request supplies a filesystem path.
const files = new Map()
for (const folder of ['', 'assets/']) {
  for (const entry of readdirSync(join(dist, folder), { withFileTypes: true })) {
    const type = types[extname(entry.name)]
    if (!entry.isFile() || !type) continue
    const body = readFileSync(join(dist, folder, entry.name))
    files.set('/' + folder + entry.name, { type, body })
  }
}
const index = files.get('/index.html')
if (!index) throw new Error('Run npm run build to create dist/index.html.')

function proxyApi(req, res) {
  // Pass through authentication cookies, range requests, uploads and streaming AI replies.
  const headers = { ...req.headers, host: host + ':8081', connection: 'close' }
  const upstream = request({ host, port: 8081, method: req.method, path: req.url, headers }, (reply) => {
    res.writeHead(reply.statusCode, reply.headers)
    reply.on('error', () => res.destroy())
    reply.pipe(res)
  })
  upstream.on('error', () => {
    if (res.headersSent) res.destroy()
    else res.writeHead(502).end()
  })
  res.on('close', () => upstream.destroy())
  req.on('error', () => upstream.destroy())
  req.pipe(upstream)
}

createServer((req, res) => {
  if (![host + ':' + port, 'localhost:' + port].includes(req.headers.host)) return res.writeHead(403).end()
  const pathname = req.url.split('?', 1)[0]
  if (pathname === '/api' || pathname.startsWith('/api/')) return proxyApi(req, res)
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
  const page = pathname === '/' || (!pathname.startsWith('/assets/') && req.headers.accept?.includes('text/html'))
  const file = files.get(pathname) ?? (page ? index : undefined)
  if (!file) return res.writeHead(404).end()
  res.writeHead(200, {
    'Content-Type': file.type,
    'Content-Length': file.body.length,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-cache',
  })
  res.end(req.method === 'HEAD' ? undefined : file.body)
}).listen(port, host)
