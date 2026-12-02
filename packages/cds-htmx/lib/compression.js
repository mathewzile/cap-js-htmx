const zlib = require('zlib')
const crypto = require('crypto')
const { promisify } = require('util')

const brotli = promisify(zlib.brotliCompress)
const gzip = promisify(zlib.gzip)
const zstd = typeof zlib.zstdCompress === 'function' ? promisify(zlib.zstdCompress) : null // Node 22.15 and later

/** What the plugin can send, best first. */
const ENCODINGS = [zstd && 'zstd', 'br', 'gzip'].filter(Boolean)

/** The best encoding the client accepts (`Accept-Encoding`, with `q=0` meaning "not this one"), or `null`. */
function pickEncoding(header) {
  const accepted = new Set()
  for (const part of String(header || '').split(',')) {
    const [name, ...params] = part.trim().toLowerCase().split(';')
    const q = params.map(p => /^\s*q\s*=\s*([\d.]+)\s*$/.exec(p)).find(Boolean)
    if (name && (!q || Number(q[1]) > 0)) accepted.add(name.trim())
  }
  return ENCODINGS.find(encoding => accepted.has(encoding)) ?? null
}

/** Compresses with the speed of a response in mind (`level: 'fast'`) or the size of a file that is made once (`'best'`). */
function compress(encoding, source, level = 'fast') {
  const best = level === 'best'
  switch (encoding) {
    case 'zstd': return zstd(source, { params: { [zlib.constants.ZSTD_c_compressionLevel]: best ? 19 : 3 } })
    case 'br': return brotli(source, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: best ? 5 : 4, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: source.length } })
    case 'gzip': return gzip(source, { level: best ? 9 : 6 })
    default: throw new Error(`Unknown encoding ${encoding}`)
  }
}

const MIN_BYTES = 1024
const TYPES = /^(text\/html|text\/csv)\b/i

/** Compresses the one-shot HTML and CSV bodies a route sends with `res.send` (pages, fragments, `$table` rows, the CSV export), when the
 *  client accepts an encoding and the body is 1 KB or more. It wraps `res.send` and nothing else: the SSE stream is written with `res.write`,
 *  so it is never buffered. Left alone: `HEAD`, 204 and 304, a response that has an encoding or `Cache-Control: no-transform`, and other
 *  types. The tag is weak (`W/`), made from the body before it was compressed, so a conditional request is answered without compressing. */
function responses({ minBytes = MIN_BYTES } = {}) {
  return function compression(req, res, next) {
    const send = res.send
    res.send = function (body) {
      const encoding = pickEncoding(req.headers['accept-encoding'])
      const type = this.get('Content-Type') || (typeof body === 'string' ? 'text/html' : '')
      if (!encoding || req.method === 'HEAD' || [204, 304].includes(this.statusCode) || this.get('Content-Encoding') || /no-transform/i.test(this.get('Cache-Control') || '')
        || !TYPES.test(type) || !(typeof body === 'string' || Buffer.isBuffer(body))) return send.call(this, body)
      const source = Buffer.isBuffer(body) ? body : Buffer.from(body)
      if (source.length < minBytes) return send.call(this, body)

      this.vary('Accept-Encoding')
      if (!this.get('ETag')) this.set('ETag', `W/"${crypto.createHash('sha1').update(source).digest('base64url')}"`)
      if (req.fresh) return send.call(this, '') // 304: express answers it from the tag
      compress(encoding, source).then(compressed => {
        this.set('Content-Encoding', encoding)
        send.call(this, compressed)
      }, () => send.call(this, body)) // compression failed: the plain body
      return this
    }
    next()
  }
}

module.exports = { ENCODINGS, pickEncoding, compress, responses }
