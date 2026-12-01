// Dates and times as the Fiori elements Manage Catalogs app shows them (the reference sample, `app/manage-catalogs`).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const temporal = require('../../lib/data/temporal')
const { fieldText, formField } = require('../../lib/render/field')

const { formatTemporal, zoneName, inTimeZone, zoneOfRequest, timeZone } = temporal
// (Intl puts a narrow no-break space before AM/PM)
const plain = text => text?.replace(/ /g, ' ')
const shown = (value, type, options, zone = 'Asia/Kolkata') => plain(inTimeZone(zone, () => formatTemporal(value, type, options)))

test('a date is not moved by the time zone', () => {
  assert.equal(shown('1800-04-24', 'cds.Date', { locale: 'en' }, 'America/Los_Angeles'), 'Apr 24, 1800')
  assert.equal(shown('1800-04-24', 'cds.Date', { locale: 'de' }), '24.04.1800')
})

test('a time has seconds in a form and none in a table cell', () => {
  assert.equal(shown('08:30:00', 'cds.Time', { locale: 'en' }), '8:30:00 AM')
  assert.equal(shown('08:30:00', 'cds.Time', { locale: 'en', short: true }), '8:30 AM')
  assert.equal(shown('13:00:00', 'cds.Time', { locale: 'de', short: true }), '13:00')
})

test('a DateTime and a Timestamp are shown in the time zone of the browser', () => {
  assert.equal(shown('2026-01-15T14:05:09Z', 'cds.DateTime', { locale: 'en' }), 'Jan 15, 2026, 7:35:09 PM')
  assert.equal(shown('2026-01-15T14:05:09.123Z', 'cds.Timestamp', { locale: 'de' }, 'America/Los_Angeles'), '15.01.2026, 06:05:09')
  assert.equal(shown(new Date('2026-01-15T14:05:09Z'), 'cds.DateTime', { locale: 'en' }, 'UTC'), 'Jan 15, 2026, 2:05:09 PM')
})

test('a value without a zone is UTC, and UTC is the zone without a browser one', () => {
  assert.equal(shown('2026-01-15 14:05:09', 'cds.DateTime', { locale: 'en' }, 'Asia/Kolkata'), 'Jan 15, 2026, 7:35:09 PM')
  assert.equal(plain(formatTemporal('2026-01-15T14:05:09Z', 'cds.DateTime', { locale: 'en' })), 'Jan 15, 2026, 2:05:09 PM')
  assert.equal(inTimeZone('Not/AZone', timeZone), 'UTC')
})

test('Common.Timezone: the instant in that zone, followed by its name', () => {
  const zone = 'America/New_York'
  assert.equal(shown('2026-07-01T22:30:00Z', 'cds.DateTime', { locale: 'en', zone }), 'Jul 1, 2026, 6:30:00 PM Americas, New York')
  assert.equal(shown('2026-07-01T22:30:00Z', 'cds.DateTime', { locale: 'de', zone }), '01.07.2026, 18:30:00 Amerika, New York')
  assert.equal(shown('2026-07-01T22:30:00Z', 'cds.DateTime', { locale: 'en', zone: 'nowhere' }), 'Jul 2, 2026, 4:00:00 AM', 'an unknown zone is ignored')
})

test('the name of a time zone', () => {
  assert.equal(zoneName('Asia/Singapore', 'en'), 'Asia, Singapore')
  assert.equal(zoneName('America/Argentina/Buenos_Aires', 'en'), 'Americas, Argentina, Buenos Aires')
  assert.equal(zoneName('UTC', 'en'), 'UTC')
  assert.equal(zoneName('<b>', 'en'), '<b>', 'not a zone: as it is (the template escapes it)')
})

test('anything else is left to the caller', () => {
  assert.equal(formatTemporal('2026-01-15', 'cds.String', { locale: 'en' }), undefined)
  assert.equal(formatTemporal('soon', 'cds.Date', { locale: 'en' }), undefined)
  assert.equal(formatTemporal('25:99:00', 'cds.Time', { locale: 'en' }), undefined)
  assert.equal(formatTemporal(null, 'cds.DateTime', { locale: 'en' }), undefined)
})

test('the zone of a request: the header, else the cookie, only a zone that exists', () => {
  assert.equal(zoneOfRequest({ headers: { 'x-hf-timezone': 'Asia/Kolkata' } }), 'Asia/Kolkata')
  assert.equal(zoneOfRequest({ headers: { cookie: 'a=1; hf-tz=America%2FNew_York' } }), 'America/New_York')
  assert.equal(zoneOfRequest({ headers: { 'x-hf-timezone': 'Moon/Base', cookie: '' } }), undefined)
  assert.equal(zoneOfRequest({ headers: { cookie: 'hf-tz=%E0%A4%A' } }), undefined)
})

test('a form field: written for the locale on display and in its input, with an example and a picker', () => {
  const field = { path: 'publishedAt', cqlPath: 'publishedAt', type: 'cds.DateTime', label: 'Published At' }
  const row = { publishedAt: '2026-01-15T14:05:09Z' }
  assert.equal(plain(inTimeZone('Asia/Kolkata', () => fieldText(field, row, { locale: 'en' }))), 'Jan 15, 2026, 7:35:09 PM')
  const input = String(formField({ field }, row, { facetId: 'f', editMode: 'draft', basePath: '/htmx/admin', entitySetPath: 'Catalogs(1)', locale: 'en' }))
  assert.match(plain(input), /value="Jan 15, 2026, 7:35:09 PM"|value="Jan 15, 2026, 2:05:09 PM"/)
  assert.match(plain(input), new RegExp(`placeholder="e.g. Dec 31, ${new Date().getUTCFullYear()}, 11:59:58 PM"`))
  assert.match(input, /data-hf-temporal="datetime" data-hf-value="2026-01-15T/)
  assert.match(input, /data-hf-picker-open/)
})

test('a date-time input with its own time zone holds the time there and names the zone beside it', () => {
  const field = { path: 'reviewedAt', cqlPath: 'reviewedAt', type: 'cds.DateTime', label: 'Reviewed At', timezone: { $Path: 'reviewZone' } }
  const input = String(formField({ field }, { reviewedAt: '2026-07-01T22:30:00Z', reviewZone: 'America/New_York' }, { facetId: 'f', editMode: 'draft', basePath: '/htmx/admin', entitySetPath: 'Catalogs(1)', locale: 'en' }))
  assert.match(plain(input), /value="Jul 1, 2026, 6:30:00 PM"/)
  assert.match(input, /data-hf-value="2026-07-01T18:30:00"/)
  assert.match(input, /<span class="hf-temporal__zone">Americas, New York<\/span>/)
})

test('a time zone input shows the name of the zone and has no picker', () => {
  const field = { path: 'reviewZone', cqlPath: 'reviewZone', type: 'cds.String', label: 'Zone', isTimezone: true }
  const input = String(formField({ field }, { reviewZone: 'Europe/Berlin' }, { facetId: 'f', editMode: 'draft', basePath: '/htmx/admin', entitySetPath: 'Catalogs(1)', locale: 'en' }))
  assert.match(input, /value="Europe, Berlin"/)
  assert.doesNotMatch(input, /data-hf-picker-open/)
})

const read = (text, type, options = {}, zone = 'Asia/Kolkata') => inTimeZone(zone, () => temporal.parseTemporal(text, type, { locale: 'en-US', ...options }))

test('a typed date: what the Fiori elements input accepts', () => {
  for (const [text, day] of [['Jan 6, 2026', '2026-01-06'], ['jan 6, 2026', '2026-01-06'], ['2026-03-04', '2026-03-04'], ['01082026', '2026-01-08'], ['12/31/26', '2026-12-31']]) {
    assert.equal(read(text, 'cds.Date'), day, text)
  }
  for (const text of ['1/5/2026', 'january 7 2026', 'Feb 30, 2026', 'abc', '2026-13-01']) assert.equal(read(text, 'cds.Date'), null, text)
  for (const [text, day] of [['5.1.2026', '2026-01-05'], ['31.12.26', '2026-12-31'], ['05012026', '2026-01-05']]) {
    assert.equal(read(text, 'cds.Date', { locale: 'de-DE' }), day, text)
  }
  assert.equal(read('31. Dez. 2026', 'cds.Date', { locale: 'de-DE' }), null)
})

test('today, tomorrow and yesterday are days in the time zone of the user', () => {
  const day = offset => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10)
  assert.equal(read('today', 'cds.Date', {}, 'UTC'), day(0))
  assert.equal(read('Tomorrow', 'cds.Date', {}, 'UTC'), day(1))
  assert.equal(read('gestern', 'cds.Date', { locale: 'de' }, 'UTC'), day(-1))
})

test('a typed time', () => {
  for (const [text, time] of [['9:15 pm', '21:15:00'], ['09:15:30 AM', '09:15:30'], ['12:00 AM', '00:00:00'], ['21:45', '21:45:00'], ['7', '07:00:00'], ['0915', '09:15:00'], ['9:15\u202fPM', '21:15:00']]) {
    assert.equal(read(text, 'cds.Time'), time, text)
  }
  for (const text of ['915', '25:00', '13:00 pm', '9:70', 'noon']) assert.equal(read(text, 'cds.Time'), null, text)
  assert.equal(read('9:15 pm', 'cds.Time', { locale: 'de' }), null)
})

test('a typed date-time is read in the zone of the user', () => {
  assert.equal(read('Jan 5, 2026, 9:15:00 PM', 'cds.DateTime'), '2026-01-05T15:45:00Z')
  assert.equal(read('1/5/26, 9:15 PM', 'cds.DateTime'), '2026-01-05T15:45:00Z')
  assert.equal(read('5.1.2026, 9:15:00', 'cds.Timestamp', { locale: 'de-DE' }), '2026-01-05T03:45:00Z')
  assert.equal(read('2026-01-05T21:15:00', 'cds.DateTime'), '2026-01-05T15:45:00Z', 'what the picker may send')
  for (const text of ['Jan 5, 2026 9:15 pm', '1/5/2026, 21:15', 'Jan 5, 2026', '2026-01-05T09:15:00Z', 'Jan 5, 2026, 9:15 PM', '']) assert.equal(read(text, 'cds.DateTime'), null, text)
})

test('with Common.Timezone it is read in that zone, daylight saving included, with or without the zone name', () => {
  const zone = 'America/New_York'
  assert.equal(read('Jul 3, 2026, 10:00:00 AM', 'cds.DateTime', { zone }), '2026-07-03T14:00:00Z')
  assert.equal(read('Jan 3, 2026, 10:00:00 AM Americas, New York', 'cds.DateTime', { zone }), '2026-01-03T15:00:00Z')
})

test('the first and the last day of this week, month, quarter and year', () => {
  const { dateRange } = require('../../lib/data/date-operators')
  const now = Date.parse('2026-05-13T10:00:00Z')
  assert.deepEqual(dateRange('First Day in This Week', now), ['2026-05-11', '2026-05-11'])
  assert.deepEqual(dateRange('last day in this month', now), ['2026-05-31', '2026-05-31'])
  assert.deepEqual(dateRange('first day in this quarter', now), ['2026-04-01', '2026-04-01'])
  assert.deepEqual(dateRange('last day in this year', now), ['2026-12-31', '2026-12-31'])
})

test('a typed time zone: the id, or the name it is shown with', () => {
  const zone = temporal.parseTimeZone
  assert.equal(zone('Asia/Singapore', 'en'), 'Asia/Singapore')
  assert.equal(zone('europe, berlin', 'en'), 'Europe/Berlin')
  assert.equal(zone('Americas, New York', 'en'), 'America/New_York')
  assert.equal(zone('Amerika, New York', 'de'), 'America/New_York')
  assert.equal(zone('Mars/Base', 'en'), null)
  assert.equal(zone('Berlin', 'en'), null)
})

test('a semantic-object link shows the formatted date and passes the value on', () => {
  const field = { path: 'openedOn', cqlPath: 'openedOn', type: 'cds.Date', label: 'Opened On', semanticObject: 'Calendar' }
  const link = String(formField({ field }, { openedOn: '1800-04-24' }, { facetId: 'f', locale: 'en' }))
  assert.match(link, /data-hf-semantic-value="1800-04-24"/)
  assert.match(link, />Apr 24, 1800<\/a>/)
})
