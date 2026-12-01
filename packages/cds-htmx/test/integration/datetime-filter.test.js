// Edm.DateTimeOffset filters: SingleRange / SingleValue is a date-time picker (admin Books.createdAt, from manage-authors-htmx).
const cds = require('@sap/cds')
const path = require('node:path')
const assert = require('node:assert/strict')
const api = require('../support/hx-writes')(cds.test(path.join(__dirname, '..', '..', '..', '..')))
const { filterField } = require('../../lib/render/filter-bar')
const { parseFilters } = require('../../lib/data/filters')
const { inTimeZone } = require('../../lib/data/temporal')

const HX = { 'HX-Request': 'true' }
const total = async query => Number(/id="lr-count">([\d,]+)</.exec(String((await api.GET(`/htmx/admin/Books${query}`, { headers: HX })).data))[1].replace(/,/g, ''))
const field = (filterExpression, extra = {}) => ({ path: 'createdAt', label: 'Created', cqlPath: 'createdAt', edmType: 'Edm.DateTimeOffset', filterExpression, ...extra })

describe('date-time filters', () => {
  test('SingleRange is one control with two date-time inputs; the instant of the URL is in data-hf-utc, not in value', () => {
    const html = filterField(field('SingleRange'), { 'f.createdAt.ge': '2026-10-23T08:30:00.000Z' }).value
    assert.match(html, /data-hf-picker="range"/)
    assert.equal((html.match(/type="datetime-local"/g) || []).length, 2)
    assert.match(html, /name="f\.createdAt\.ge" type="datetime-local" step="1" class="hf-date-range__input" data-hf-utc="2026-10-23T08:30:00\.000Z"/)
    assert.match(html, /name="f\.createdAt\.le" type="datetime-local" step="1" class="hf-date-range__input" data-hf-utc=""/)
    assert.match(html, /type="hidden" name="f\.createdAt" value="" data-hf-date-operator/)
  })

  test('SingleValue is one date-time input with a picker, holding what was typed or picked', () => {
    const html = filterField(field('SingleValue'), { 'f.createdAt': '2026-10-23T08:30:00.000Z' }).value
    assert.match(html, /data-hf-temporal="datetime"/)
    assert.match(html, /name="f\.createdAt" value="Oct 23, 2026, 8:30:00/)
    assert.match(filterField(field('SingleValue'), { 'f.createdAt': 'soon' }).value, /value="soon"/)
  })

  test('a single day is a date input and, beside it, the operator', () => {
    const date = { ...field('SingleValue'), edmType: 'Edm.Date' }
    assert.match(filterField(date, { 'f.createdAt': '2026-10-23' }).value, /data-hf-picker="single"[\s\S]*name="f\.createdAt" type="date"[^>]*value="2026-10-23"[\s\S]*type="hidden" value="" data-hf-date-operator/)
    assert.match(filterField(date, { 'f.createdAt': 'today' }).value, / type="date"[^>]*value=""[\s\S]*type="hidden" name="f\.createdAt" value="today" data-hf-date-operator/)
  })

  test('without the restriction a date-time field stays a text field with conditions; a plain date is still a date picker', () => {
    assert.match(filterField(field(undefined), {}).value, /type="text"/)
    assert.match(filterField({ ...field('SingleRange'), edmType: 'Edm.Date' }, {}).value, /type="date"/)
  })

  test('instants reach the query as UTC, whatever ISO form came in', () => {
    const layout = { filterBar: { fields: [field('SingleRange')] } }
    const where = query => parseFilters(query, layout).filter(t => t?.val !== undefined).map(t => t.val)
    assert.deepEqual(where({ 'f.createdAt.ge': '2026-10-23T08:30:00.000Z' }), ['2026-10-23T08:30:00.000Z'])
    assert.deepEqual(where({ 'f.createdAt.ge': '2026-10-23T10:30:00+02:00' }), ['2026-10-23T08:30:00.000Z'])
    assert.deepEqual(where({ 'f.createdAt.le': '2026-10-23T08:30' }), ['2026-10-23T08:30:00.000Z'], 'no zone is UTC')
    assert.deepEqual(where({ 'f.createdAt.ge': 'nonsense' }), ['nonsense'])
  })

  const moments = (text, zone = 'Asia/Kolkata') => inTimeZone(zone, () => parseFilters({ 'f.createdAt': text }, { filterBar: { fields: [field('SingleRange')] } }))[0].xpr
    .flatMap(token => token?.val !== undefined ? [token.val] : typeof token === 'string' ? [token] : [])

  test('one typed moment is that second; "from - to" is a range', () => {
    assert.deepEqual(moments('Jan 15, 2026, 7:35:09 PM'), ['>=', '2026-01-15T14:05:09.000Z', 'and', '<', '2026-01-15T14:05:10.000Z'])
    assert.deepEqual(moments('2026-01-15T14:05:09.000Z'), ['>=', '2026-01-15T14:05:09.000Z', 'and', '<', '2026-01-15T14:05:10.000Z'])
    assert.deepEqual(moments('Jan 1, 2026, 12:00:00 AM - Jan 31, 2026, 11:59:59 PM'), ['>=', '2025-12-31T18:30:00.000Z', 'and', '<', '2026-01-31T18:30:00.000Z'])
    assert.deepEqual(moments('nonsense'), ['=', 'nonsense'])
    assert.deepEqual(moments('not specified'), ['is', 'null'])
  })

  test('an operator is whole days of the time zone of the user; the last minutes and hours end now', () => {
    const [, from, , , before] = moments('month 2026-03', 'America/New_York')
    assert.deepEqual([from, before], ['2026-03-01T05:00:00.000Z', '2026-04-01T04:00:00.000Z'], 'daylight saving starts in the month')
    const [, start, , , end] = moments('last 2 hours')
    assert.ok(Math.abs(Date.parse(end) - Date.parse(start) - 2 * 3600000 - 1000) < 2)
  })

  test('a day typed as the user writes dates', () => {
    const date = { ...field(undefined), edmType: 'Edm.Date' }
    const where = parseFilters({ 'f.createdAt': 'Apr 24, 1800' }, { filterBar: { fields: [date] } })
    assert.equal(where.at(-1).val, '1800-04-24')
  })

  test('the List Report filters by the range', async () => {
    const all = await total('')
    assert.ok(all > 0)
    assert.equal(await total('?f.createdAt.ge=2000-01-01T00:00:00.000Z'), all)
    assert.equal(await total('?f.createdAt.ge=2000-01-01T00:00:00.000Z&f.createdAt.le=2100-01-01T00:00:00.000Z'), all)
    assert.equal(await total('?f.createdAt.le=2000-01-01T00:00:00.000Z'), 0)
    assert.equal(await total('?f.createdAt.ge=2100-01-01T00:00:00.000Z'), 0)
  })

  test('the page puts the filter in the filter bar', async () => {
    const page = String((await api.GET('/htmx/admin/Books', { headers: HX })).data)
    assert.match(page, /data-hf-filter="createdAt"[\s\S]*?data-hf-picker="range"/)
  })
})
