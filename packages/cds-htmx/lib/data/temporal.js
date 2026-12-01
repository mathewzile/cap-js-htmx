/** Dates and times the way Fiori elements shows them: in the user's locale and, for a `DateTime` or `Timestamp`, in the time
 *  zone of the browser (`X-Hf-Timezone`) or the one `Common.Timezone` names. Inputs show and take the same forms
 *  (`parseTemporal`), in an Object Page and in the date-time filters; the CSV export keeps the OData values. */
const { AsyncLocalStorage } = require('node:async_hooks')

const DATE_TIME = new Set(['cds.DateTime', 'cds.Timestamp'])
const isTemporal = type => type === 'cds.Date' || type === 'cds.Time' || DATE_TIME.has(type)

/** The browser's time zone belongs to the request (or push) that renders, not to a module global. */
const scope = new AsyncLocalStorage()

const known = new Map() // zone id -> whether Intl accepts it (the id comes from the client)
function isTimeZone(zone) {
  if (typeof zone !== 'string' || !zone || zone.length > 64) return false
  if (!known.has(zone)) {
    let ok = true
    try { new Intl.DateTimeFormat('en', { timeZone: zone }) } catch { ok = false }
    if (known.size > 1000) known.clear()
    known.set(zone, ok)
  }
  return known.get(zone)
}

/** The zone a request names: the `X-Hf-Timezone` header, or the `hf-tz` cookie a full page load carries. */
function zoneOfRequest(req) {
  const named = req?.headers?.['x-hf-timezone'] ?? /(?:^|;\s*)hf-tz=([^;]+)/.exec(req?.headers?.cookie ?? '')?.[1]
  if (named == null) return undefined
  let zone = named
  try { zone = decodeURIComponent(named) } catch { /* taken as it is */ }
  return isTimeZone(zone) ? zone : undefined
}

/** Runs `fn` with `zone` as the user's time zone (UTC when there is none). */
const inTimeZone = (zone, fn) => scope.run(isTimeZone(zone) ? zone : 'UTC', fn)
const timeZone = () => scope.getStore() ?? 'UTC'

const formats = new Map()
function format(locale, options, date) {
  const key = `${locale}|${JSON.stringify(options)}`
  let formatter = formats.get(key)
  if (!formatter) {
    try { formatter = new Intl.DateTimeFormat(locale || 'en', options) } catch { formatter = new Intl.DateTimeFormat('en', options) }
    if (formats.size > 1000) formats.clear()
    formats.set(key, formatter)
  }
  return formatter.format(date)
}

// IANA areas whose name `Intl.DisplayNames` can translate (UN M.49 region codes); other ids keep their area as written
const AREAS = { Africa: '002', America: '019', Antarctica: 'AQ', Asia: '142', Europe: '150' }

/** "Americas, New York" for `America/New_York`, as UI5 names a time zone. The city is the one of the id (English). */
function zoneName(zone, locale) {
  if (!isTimeZone(zone) || !zone.includes('/')) return String(zone ?? '')
  const [area, ...rest] = zone.split('/')
  return [areaName(area, locale), ...rest.map(part => part.replace(/_/g, ' '))].join(', ')
}

function areaName(area, locale) {
  if (!AREAS[area]) return area
  try { return new Intl.DisplayNames([locale || 'en'], { type: 'region' }).of(AREAS[area]) } catch { return area }
}

/** The display text of a `cds.Date`, `cds.Time`, `cds.DateTime` or `cds.Timestamp` value, or `undefined` when the value is not
 *  one (the caller then shows it as it is). `zone` is the property's `Common.Timezone` value: the instant is shown in it, and
 *  its name follows. `short` is a table cell, where FE shows a time without seconds. */
function formatTemporal(value, type, { locale, zone, short = false } = {}) {
  if (!isTemporal(type) || value == null || value === '') return undefined
  const text = value instanceof Date ? value.toISOString() : String(value)
  if (type === 'cds.Date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return undefined
    const date = new Date(`${text}T00:00:00Z`)
    return Number.isNaN(date.getTime()) ? undefined : format(locale, { dateStyle: 'medium', timeZone: 'UTC' }, date)
  }
  if (type === 'cds.Time') {
    if (!/^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(text)) return undefined
    const date = new Date(`1970-01-01T${text}Z`)
    return Number.isNaN(date.getTime()) ? undefined : format(locale, { timeStyle: short ? 'short' : 'medium', timeZone: 'UTC' }, date)
  }
  // (a database may leave the "Z" of a UTC value away)
  const date = new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(text) ? text : `${text.replace(' ', 'T')}Z`)
  if (Number.isNaN(date.getTime())) return undefined
  const own = isTimeZone(zone) ? zone : undefined
  const shown = format(locale, { dateStyle: 'medium', timeStyle: 'medium', timeZone: own ?? timeZone() }, date)
  return own ? `${shown} ${zoneName(own, locale)}` : shown
}

// ---------- typed input -> the stored value, accepting what the Fiori elements inputs accept (en-US and de-DE checked against them) ----------

const clean = text => String(text).replace(/[\u00a0\u2009\u202f]/g, ' ').replace(/\s+/g, ' ').trim()
const escapeRe = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const pad = (n, width = 2) => String(n).padStart(width, '0')
const partsOf = (locale, options, date) => {
  try { return new Intl.DateTimeFormat(locale || 'en', { ...options, timeZone: 'UTC' }).formatToParts(date) } catch { return new Intl.DateTimeFormat('en', { ...options, timeZone: 'UTC' }).formatToParts(date) }
}
const SAMPLE = new Date(Date.UTC(2026, 10, 22, 13, 4, 5))

const dateInfos = new Map() // locale -> how its medium and short dates are written
function dateInfo(locale) {
  let info = dateInfos.get(locale)
  if (info) return info
  const pattern = style => {
    const parts = partsOf(locale, { dateStyle: style }, SAMPLE)
    const month = parts.find(p => p.type === 'month')?.value ?? ''
    const names = /^\d+$/.test(month) ? null : Array.from({ length: 12 }, (_, i) => clean(partsOf(locale, { dateStyle: style }, new Date(Date.UTC(2026, i, 22))).find(p => p.type === 'month').value).toLowerCase())
    const source = parts.map(p => {
      if (p.type === 'month') return names ? `(?<m>${[...names].sort((a, b) => b.length - a.length).map(escapeRe).join('|')})` : '(?<m>\\d{1,2})'
      if (p.type === 'day') return '(?<d>\\d{1,2})'
      if (p.type === 'year') return p.value.length === 2 ? '(?<y>\\d{2})' : '(?<y>\\d{4})'
      return escapeRe(p.value.replace(/[\u00a0\u2009\u202f]/g, ' ')).replace(/ /g, ' ?')
    }).join('')
    return { regex: new RegExp(`^${source}$`, 'i'), names, order: parts.map(p => ({ month: 'm', day: 'd', year: 'y' })[p.type]).filter(Boolean) }
  }
  const relative = {}
  try {
    const format = new Intl.RelativeTimeFormat(locale || 'en', { numeric: 'auto' })
    for (const offset of [-1, 0, 1]) relative[clean(format.format(offset, 'day')).toLowerCase()] = offset
  } catch { /* no relative words */ }
  info = { medium: pattern('medium'), short: pattern('short'), relative }
  if (dateInfos.size > 200) dateInfos.clear()
  dateInfos.set(locale, info)
  return info
}

/** `yyyy-mm-dd` for a real day of the calendar, otherwise null. */
function isoDay(year, month, day) {
  const date = new Date(Date.UTC(2000, 0, 1))
  date.setUTCFullYear(year, month - 1, day)
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day && year > 0 ? `${pad(year, 4)}-${pad(month)}-${pad(day)}` : null
}

function matchDay(pattern, text) {
  const found = pattern.regex.exec(text)?.groups
  if (!found) return null
  let year = Number(found.y)
  if (found.y.length === 2) { // the year of the two digits that is at most 70 years back or 29 ahead
    const now = new Date().getUTCFullYear()
    year += Math.floor(now / 100) * 100
    if (year > now + 29) year -= 100
    else if (year < now - 70) year += 100
  }
  const month = pattern.names ? pattern.names.indexOf(found.m.toLowerCase()) + 1 : Number(found.m)
  return isoDay(year, month, Number(found.d))
}

/** A date as typed: the locale's medium or short form, `yyyy-mm-dd`, eight digits in the locale's order, or today / tomorrow / yesterday. */
function parseDay(text, locale) {
  const info = dateInfo(locale)
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text)
  if (iso) return isoDay(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  if (/^\d{8}$/.test(text)) {
    let at = 0
    const found = {}
    for (const part of info.short.order) { const width = part === 'y' ? 4 : 2; found[part] = Number(text.slice(at, at + width)); at += width }
    return isoDay(found.y, found.m, found.d)
  }
  const offset = info.relative[text.toLowerCase()]
  if (offset !== undefined) {
    const today = partsOf('en', { year: 'numeric', month: 'numeric', day: 'numeric' }, new Date(wallNow(timeZone()) + offset * 86400000))
    const of = type => Number(today.find(p => p.type === type).value)
    return isoDay(of('year'), of('month'), of('day'))
  }
  return matchDay(info.medium, text) ?? matchDay(info.short, text)
}

/** The locale's words for before and after noon (none on a 24 hour clock). */
function dayPeriods(locale) {
  const at = hour => partsOf(locale, { timeStyle: 'medium' }, new Date(Date.UTC(2026, 0, 1, hour))).find(p => p.type === 'dayPeriod')?.value
  const am = at(1)
  return am ? { am: clean(am).toLowerCase(), pm: clean(at(13)).toLowerCase() } : null
}

/** A time as typed -> `hh:mm:ss`. `full` is the time of a typed date-time: it needs its minutes (`seconds`: and seconds) and, on a
 *  12 hour clock, the half of the day. A time on its own may be just the hour, and may be written on a 24 hour clock. */
function parseClock(text, locale, { full = false, seconds = false } = {}) {
  let rest = text.toLowerCase()
  let half
  const periods = dayPeriods(locale)
  if (periods) {
    const words = [[periods.am, 'am'], [periods.pm, 'pm'], ['a.m.', 'am'], ['p.m.', 'pm'], ['am', 'am'], ['pm', 'pm']]
    for (const [word, value] of words) {
      if (rest.endsWith(word)) { half = value; rest = rest.slice(0, -word.length).trim(); break }
      if (rest.startsWith(word)) { half = value; rest = rest.slice(word.length).trim(); break }
    }
  }
  const found = /^(\d{1,2})(?::(\d{1,2})(?::(\d{1,2}))?)?$/.exec(rest) ?? (full ? null : /^(\d{2})(\d{2})(\d{2})?$/.exec(rest))
  if (!found) return null
  if (full && (found[2] === undefined || (seconds && found[3] === undefined) || (periods && !half))) return null
  let hour = Number(found[1])
  const minute = Number(found[2] ?? 0)
  const second = Number(found[3] ?? 0)
  if (half) {
    if (hour < 1 || hour > 12) return null
    hour = (hour % 12) + (half === 'pm' ? 12 : 0)
  }
  return hour < 24 && minute < 60 && second < 60 ? `${pad(hour)}:${pad(minute)}:${pad(second)}` : null
}

const zoned = (zone, ms) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', era: 'short' }).formatToParts(new Date(ms)).map(p => [p.type, p.value]))
  const date = new Date(Date.UTC(2000, 0, 1, Number(parts.hour) % 24, Number(parts.minute), Number(parts.second)))
  date.setUTCFullYear(Number(parts.year), Number(parts.month) - 1, Number(parts.day))
  return date.getTime()
}
/** The wall clock of `zone` right now, as if it were UTC. */
const wallNow = zone => zoned(zone, Date.now())

/** `yyyy-mm-dd` and `hh:mm:ss` of a wall clock in `zone` -> the instant, `yyyy-mm-ddThh:mm:ssZ`. */
function instantOf(day, clock, zone) {
  const wall = new Date(`${day}T${clock}Z`).getTime()
  const offset = ms => zoned(zone, ms) - Math.floor(ms / 1000) * 1000
  const first = wall - offset(wall)
  return `${new Date(wall - offset(first)).toISOString().slice(0, 19)}Z`
}

/** A date-time as typed: the locale's medium date with a time to the second, or its short date with a time to the minute, joined as
 *  the locale joins them. (`yyyy-mm-ddThh:mm:ss`, a wall clock, is what the date-time picker may send.) */
function parseDateTime(text, locale, zone) {
  const wall = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)$/.exec(text)
  if (wall) return parseDay(wall[1], locale) && parseClock(wall[2], 'de') ? instantOf(wall[1], wall[2], zone) : null
  const parts = partsOf(locale, { dateStyle: 'medium', timeStyle: 'medium' }, SAMPLE)
  const hour = parts.findIndex(p => p.type === 'hour' || p.type === 'dayPeriod')
  const joint = clean(parts[hour - 1]?.value ?? '') || ' '
  const info = dateInfo(locale)
  for (let at = text.indexOf(joint); at !== -1; at = text.indexOf(joint, at + 1)) {
    const date = text.slice(0, at).trim()
    const time = text.slice(at + joint.length).trim()
    for (const [pattern, seconds] of [[info.medium, true], [info.short, false]]) {
      const day = matchDay(pattern, date)
      const clock = day && parseClock(time, locale, { full: true, seconds })
      if (clock) return instantOf(day, clock, zone)
    }
  }
  return null
}

/** What was typed into the input of a `cds.Date`, `cds.Time`, `cds.DateTime` or `cds.Timestamp` -> the value to store, or null when
 *  it is not one. `zone` is the property's `Common.Timezone` value (a date-time is read in it, otherwise in the user's zone). */
function parseTemporal(input, type, { locale, zone } = {}) {
  let text = clean(input)
  if (type === 'cds.Date') return parseDay(text, locale)
  if (type === 'cds.Time') return parseClock(text, locale)
  if (!DATE_TIME.has(type)) return null
  const own = isTimeZone(zone) ? zone : undefined
  const name = own && zoneName(own, locale) // a value copied from a table carries the zone's name
  if (name && text.endsWith(` ${name}`)) text = text.slice(0, -name.length).trim()
  return parseDateTime(text, locale, own ?? timeZone())
}

let zoneIds
/** What was typed into a time zone input (the id, or the name it is shown with) -> the IANA id, or null. */
function parseTimeZone(input, locale) {
  const text = clean(input)
  const [area, ...rest] = text.split(/\s*,\s*/)
  const areaId = Object.keys(AREAS).find(id => areaName(id, locale).toLowerCase() === area.toLowerCase()) ?? area
  const candidates = [text, ...(rest.length ? [[areaId, ...rest].join('/').replace(/ /g, '_')] : [])]
  zoneIds ??= new Map([...(Intl.supportedValuesOf?.('timeZone') ?? []), 'UTC'].map(id => [id.toLowerCase(), id]))
  for (const candidate of candidates) {
    const known = zoneIds.get(candidate.toLowerCase())
    if (known) return known
    if (candidate.includes('/') && isTimeZone(candidate)) return candidate // an id ICU lists under its older name
  }
  return null
}

/** What an input holds for a stored value (no zone name), and the same moment as a wall clock for the picker. */
function inputValue(value, type, { locale, zone } = {}) {
  if (value == null || value === '') return { text: '', wall: '' }
  const text = value instanceof Date ? value.toISOString() : String(value)
  const own = isTimeZone(zone) ? zone : timeZone()
  const shown = type === 'cds.Date' || type === 'cds.Time' ? formatTemporal(text, type, { locale }) : inTimeZone(own, () => formatTemporal(text, type, { locale }))
  if (shown === undefined) return { text, wall: '' }
  if (type === 'cds.Date' || type === 'cds.Time') return { text: shown, wall: text }
  const instant = new Date(/Z$|[+-]\d\d:?\d\d$/.test(text) ? text : `${text.replace(' ', 'T')}Z`).getTime()
  return { text: shown, wall: new Date(zoned(own, instant)).toISOString().slice(0, 19) }
}

/** The sample FE shows in the placeholder and in the message of an input: the last second of this year. */
function sampleValue(type, locale) {
  const year = new Date().getUTCFullYear()
  if (type === 'timezone') return zoneName('America/New_York', locale)
  if (type === 'cds.Date') return formatTemporal(`${year}-12-31`, type, { locale })
  if (type === 'cds.Time') return formatTemporal('23:59:58', type, { locale })
  return inTimeZone('UTC', () => formatTemporal(`${year}-12-31T23:59:58Z`, type, { locale }))
}

module.exports = { formatTemporal, zoneName, isTemporal, isTimeZone, zoneOfRequest, inTimeZone, timeZone, parseTemporal, parseTimeZone, inputValue, sampleValue, instantOf, wallNow }
