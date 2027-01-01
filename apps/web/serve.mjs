// Serves a folder made by site.mjs on this computer: node serve.mjs FOLDER [PORT]
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'

const [root, port = 8470] = process.argv.slice(2)
const KINDS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.wgsl': 'text/plain', '.ttf': 'font/ttf' }
http.createServer((q, a) => {
  const name = decodeURIComponent(new URL(q.url, 'http://x').pathname), file = path.join(root, path.normalize(name === '/' ? '/index.html' : name))
  // Without these two a page may not share memory between its workers.
  const head = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' }
  let size
  try { const s = fs.statSync(file); if (!s.isFile()) throw 0; size = s.size } catch { a.writeHead(404, head); return a.end() }
  head['Content-Type'] = KINDS[path.extname(file)] ?? 'application/octet-stream'
  const part = /^bytes=(\d+)-(\d*)$/.exec(q.headers.range ?? '')
  const [from, to] = part ? [+part[1], Math.min(size - 1, part[2] ? +part[2] : size - 1)] : [0, size - 1]
  if (part) head['Content-Range'] = `bytes ${from}-${to}/${size}`
  head['Content-Length'] = to - from + 1
  a.writeHead(part ? 206 : 200, head)
  fs.createReadStream(file, { start: from, end: to }).on('error', () => a.destroy()).pipe(a)
}).listen(+port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/`))
