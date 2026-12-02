// The rendered HTML and CSV are compressed with the best encoding the client accepts, one layer per response; the SSE stream is not touched.
const cds = require('@sap/cds')
const path = require('node:path')
const http = require('node:http')
const zlib = require('node:zlib')
const assert = require('node:assert/strict')
const express = require('express')
const api = require('../support/hx-writes')(cds.test(path.join(__dirname, '..', '..', '..', '..')))
const { pickEncoding, responses } = require('../../lib/compression')

const DECODE = { zstd: zlib.zstdDecompressSync, br: zlib.brotliDecompressSync, gzip: zlib.gunzipSync }
const raw = (url, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
  http.request(url, { method, headers }, res => {
    const chunks = []
    res.on('data', c => chunks.push(c))
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }))
  }).on('error', reject).end()
})
const serve = async (app, fn) => {
  const server = await new Promise(resolve => { const s = app.listen(0, () => resolve(s)) })
  try { return await fn(`http://localhost:${server.address().port}`) } finally { server.closeAllConnections(); server.close() }
}

describe('the encoding that is picked', () => {
  test('zstd first, then br, then gzip; q=0 and unknown encodings are not taken', () => {
    assert.equal(pickEncoding('gzip, deflate, br, zstd'), 'zstd')
    assert.equal(pickEncoding('gzip, br'), 'br')
    assert.equal(pickEncoding('deflate, gzip;q=0.5'), 'gzip')
    assert.equal(pickEncoding('zstd;q=0, br'), 'br')
    assert.equal(pickEncoding('identity'), null)
    assert.equal(pickEncoding(undefined), null)
    assert.equal(pickEncoding('*'), null)
  })
})

describe('the middleware', () => {
  const big = '<p>' + 'a long line of text '.repeat(200) + '</p>'
  const app = express()
  app.use(responses())
  app.get('/html', (req, res) => res.type('html').send(big))
  app.get('/small', (req, res) => res.type('html').send('<p>small</p>'))
  app.get('/csv', (req, res) => res.type('text/csv').send('a,b\n' + '1,2\n'.repeat(500)))
  app.get('/json', (req, res) => res.json({ text: big }))
  app.get('/encoded', (req, res) => { res.set('Content-Encoding', 'identity'); res.type('html').send(big) })
  app.get('/no-transform', (req, res) => { res.set('Cache-Control', 'no-transform'); res.type('html').send(big) })
  app.get('/empty', (req, res) => res.status(204).send())
  app.get('/events', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' }).flushHeaders()
    res.write(': ping\n\n')
    setTimeout(() => res.end(), 2000).unref()
  })

  test('HTML and CSV are compressed in every encoding, and decode to what was sent', () => serve(app, async base => {
    for (const encoding of ['zstd', 'br', 'gzip']) {
      for (const [url, type] of [['/html', /text\/html/], ['/csv', /text\/csv/]]) {
        const res = await raw(base + url, { 'Accept-Encoding': encoding })
        assert.equal(res.headers['content-encoding'], encoding, `${url} ${encoding}`)
        assert.match(res.headers['content-type'], type)
        assert.match(res.headers.vary, /Accept-Encoding/i)
        assert.match(res.headers.etag, /^W\//)
        assert.ok(res.body.length < 300, 'much smaller than the page')
        const plain = DECODE[encoding](res.body).toString()
        assert.ok(plain.startsWith(url === '/html' ? '<p>a long' : 'a,b'))
      }
    }
  }))

  test('a client that takes nothing, small bodies, other types, encoded and no-transform responses, 204 and HEAD are sent as they are', () => serve(app, async base => {
    const accepts = { 'Accept-Encoding': 'gzip' }
    assert.equal((await raw(base + '/html', { 'Accept-Encoding': 'identity' })).headers['content-encoding'], undefined)
    for (const url of ['/small', '/json', '/no-transform', '/empty']) assert.equal((await raw(base + url, accepts)).headers['content-encoding'], undefined, url)
    assert.equal((await raw(base + '/encoded', accepts)).headers['content-encoding'], 'identity', 'an encoding that is already there stays')
    assert.equal((await raw(base + '/html', accepts, 'HEAD')).headers['content-encoding'], undefined)
  }))

  test('the tag answers a conditional request without a body', () => serve(app, async base => {
    const first = await raw(base + '/html', { 'Accept-Encoding': 'br' })
    const again = await raw(base + '/html', { 'Accept-Encoding': 'br', 'If-None-Match': first.headers.etag })
    assert.equal(again.status, 304)
    assert.equal(again.body.length, 0)
  }))

  test('the event stream is not buffered: its first line arrives at once', () => serve(app, async base => {
    const started = Date.now()
    const first = await new Promise((resolve, reject) => http.get(base + '/events', { headers: { 'Accept-Encoding': 'gzip' } }, res => {
      res.once('data', chunk => { res.destroy(); resolve({ headers: res.headers, text: chunk.toString() }) })
    }).on('error', reject))
    assert.ok(Date.now() - started < 1000)
    assert.equal(first.text, ': ping\n\n')
    assert.equal(first.headers['content-encoding'], undefined)
  }))
})

describe('the plugin', () => {
  test('a page, a table fragment and the CSV export are compressed; the event stream is not', async () => {
    const ask = (url, extra = {}) => raw(api.url + url, { 'Accept-Encoding': 'zstd, br, gzip', ...extra })
    for (const url of ['/htmx/admin/Books', '/htmx/admin/Books/$table?$top=50']) {
      const res = await ask(url, url.includes('$table') ? { 'HX-Request': 'true' } : {})
      assert.equal(res.headers['content-encoding'], 'zstd', url)
      assert.match(zlib.zstdDecompressSync(res.body).toString(), /<tr|<html|hf-/)
    }
    const csv = await ask('/htmx/admin/Books/$export')
    assert.equal(csv.status, 200)
    assert.equal(csv.headers['content-encoding'], 'zstd')
    assert.match(zlib.zstdDecompressSync(csv.body).toString(), /,/)
    const plain = await raw(api.url + '/htmx/admin/Books', { 'Accept-Encoding': 'identity' })
    assert.equal(plain.headers['content-encoding'], undefined)
    assert.match(plain.body.toString(), /<html|hf-/)
    const events = await new Promise((resolve, reject) => http.get(api.url + '/htmx/admin/$events', { headers: { 'Accept-Encoding': 'gzip' } }, res => {
      resolve({ headers: res.headers }); res.destroy()
    }).on('error', reject))
    assert.equal(events.headers['content-encoding'], undefined)
  })
})
