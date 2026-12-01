/** Query-string filters -> CXN `where` array (§3.3: "the parser whitelists element names against
 *  the model (no injection)"). Only `f.<path>[.op]` keys whose `<path>` matches a filter-bar field
 *  already present in the `LRLayout` are honored; everything else (unknown params, typos, an
 *  attacker trying `f.__proto__` or a raw SQL fragment) is silently ignored rather than rejected,
 *  matching how FE's own filter bar only ever sends values for fields it rendered.
 *  Special case: `f.EditingStatus` maps to draft-state WHERE logic (not a model element). */

const cds = require('@sap/cds')
const temporal = require('./temporal')
const { dateRange, isNotSpecified } = require('./date-operators')

/** A date-time filter value as the UTC instant the column holds (`2026-10-23T08:30:00.000Z`): the page sends exactly that, any other
 *  ISO form (an offset, no zone = UTC) is converted; anything that is no date-time is left alone (it just matches nothing). */
function instant(raw) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(raw)) return raw
  const date = new Date(/(?:Z|[+-]\d\d:?\d\d)$/i.test(raw) ? raw : `${raw}Z`)
  return Number.isNaN(date.getTime()) ? raw : date.toISOString()
}

const isoWall = /^\d{4}-\d\d-\d\dT\d\d:\d\d/
const nextDay = day => new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)
const shift = (iso, ms) => new Date(Date.parse(iso) + ms).toISOString()

/** A typed date-time (as the user writes it, or ISO) as a UTC instant, or null. */
function typedInstant(text) {
  const value = isoWall.test(text) ? instant(text) : temporal.parseTemporal(text, 'cds.DateTime', { locale: cds.context?.locale })
  return value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null
}

/** What a date-time field's value stands for: an operator (days of the user's time zone, or the last / next minutes and hours),
 *  "from - to", or one moment (to the second). */
function momentsWhere(column, text) {
  if (isNotSpecified(text)) return [column, 'is', 'null']
  const between = (from, before) => [column, '>=', val(from), 'and', column, '<', val(before)]
  const recent = /^(last|next) (\d+) (minute|hour)s$/i.exec(text.trim())
  if (recent) {
    const span = Number(recent[2]) * (recent[3].toLowerCase() === 'hour' ? 3600000 : 60000)
    const now = new Date().toISOString()
    return recent[1].toLowerCase() === 'last' ? between(shift(now, -span), shift(now, 1000)) : between(now, shift(now, span))
  }
  const zone = temporal.timeZone()
  const days = dateRange(text, temporal.wallNow(zone))
  const midnight = day => new Date(temporal.instantOf(day, '00:00:00', zone)).toISOString()
  if (days) return between(midnight(days[0]), midnight(nextDay(days[1])))
  const one = typedInstant(text)
  if (one) return between(one, shift(one, 1000))
  const ends = text.split(/\s+[-–]\s+/).map(typedInstant)
  if (ends.length === 2 && ends.every(Boolean)) return between(ends[0], shift(ends[1], 1000))
  return [column, '=', val(text)] // nothing of the kind: matches nothing
}

/** A day typed as the user writes dates, as the column holds it. */
const typedDay = text => /^\d{4}-\d\d-\d\d$/.test(text) ? text : temporal.parseTemporal(text, 'cds.Date', { locale: cds.context?.locale }) ?? text

const OPS = { eq: '=', ge: '>=', le: '<=', gt: '>', lt: '<', ne: '!=' }
const KEY = /^f\.([^.]+)(?:\.(ge|le|gt|lt|ne|eq))?$/

const NUMERIC_TYPES = /^Edm\.(Int\d+|Byte|SByte|Decimal|Double|Single)$/

/** A filter value as the column holds it. The field's Edm type decides: a String such as an ISBN (`0123`) stays text,
 *  only numeric types become numbers and only Boolean becomes true/false. A field without a type keeps the guess by shape. */
function coerce(raw, field) {
  const type = field?.edmType
  const asNumber = /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw
  if (!type) return raw === 'true' ? true : raw === 'false' ? false : asNumber
  if (type === 'Edm.Boolean') return raw === 'true' ? true : raw === 'false' ? false : raw
  return NUMERIC_TYPES.test(type) ? asNumber : raw
}

/** EditingStatus values -> draft-state predicate. Kept flat (no `xpr` grouping, only `and`) so lean
 *  draft still sees `IsActiveEntity` at the top level of the `where` and routes to the drafts table.
 *  `ALL` is FE's "All" (actives + own drafts): lean draft reads only the active rows unless the query asks for
 *  `IsActiveEntity = false or SiblingEntity.IsActiveEntity = null`, so that is what `ALL` (and no status) adds. */
const ref = path => ({ ref: path.split('.') })
const val = v => ({ val: v })

const EDITING_STATUS = {
  ALL: [ref('IsActiveEntity'), '=', val(false), 'or', ref('SiblingEntity.IsActiveEntity'), '=', val(null)],
  OWN_DRAFT: [ref('IsActiveEntity'), '=', val(false)],
  UNCHANGED: [ref('IsActiveEntity'), '=', val(true), 'and', ref('HasDraftEntity'), '=', val(false)]
}

/** `query` is `req.query` (already URL-decoded by express). Returns a CXN predicate array usable
 *  as `SELECT.where(...)`, e.g. `[{ref:['stock']}, '>=', {val:10}, 'and', {ref:['genre_ID']}, 'in',
 *  {list:[{val:'A'},{val:'B'}]}]`. Every token must be a real CXN object: `.where(array)` passes the
 *  array through untouched, and a bare string there is rendered into the SQL verbatim. */
function parseFilters(query, layout) {
  // the rendered filter fields, and the properties "Add Filter" may add (nothing else filters)
  const byPath = new Map([...(layout.filterBar.available || []), ...layout.filterBar.fields].map(f => [f.path, f]))
  const clauses = []

  // not a model element, so it bypasses the filter-bar whitelist -- but only for draft roots, and
  // only with one of the fixed values (anything else is ignored like an unknown field)
  if (layout.filterBar.editingStatus) {
    const status = query?.['f.EditingStatus']
    clauses.push(...EDITING_STATUS[Object.hasOwn(EDITING_STATUS, status) ? status : 'ALL'])
  }

  for (const [key, raw] of Object.entries(query || {})) {
    const m = key.match(KEY)
    if (!m) continue
    const [, path, op = 'eq'] = m
    const field = byPath.get(path)
    if (!field) continue // whitelist: not a rendered filter-bar field -> ignore
    const rawValues = (Array.isArray(raw) ? raw : [raw]).filter(v => typeof v === 'string' && v !== '')
    if (!rawValues.length) continue
    if (op === 'eq' && field.edmType === 'Edm.DateTimeOffset' && rawValues.length === 1 && !/[;*<>]|\.\.\.|^!/.test(rawValues[0])) {
      if (clauses.length) clauses.push('and')
      clauses.push({ xpr: momentsWhere(ref(field.cqlPath), rawValues[0]) })
      continue
    }
    if (op === 'eq' && rawValues.some(v => isCondition(v, field))) {
      const where = conditionsToWhere(field, rawValues.flatMap(v => v.split(';')).filter(v => v !== ''))
      if (where.length) { if (clauses.length) clauses.push('and'); clauses.push(...where) }
      continue
    }
    const values = rawValues.map(v => field.edmType === 'Edm.DateTimeOffset' ? instant(v) : isDate(field) ? typedDay(v) : coerce(v, field))
    if (clauses.length) clauses.push('and')
    if (op === 'eq' && values.length > 1) clauses.push(ref(field.cqlPath), 'in', { list: values.map(val) })
    else clauses.push(ref(field.cqlPath), OPS[op], val(values[0]))
  }

  return clauses
}

/** The "Define Conditions" dialog and typing write FE's condition syntax into the field: `a;b` (any of),
 *  `*a*` contains, `a*` starts with, `*a` ends with, `!a` not equal. A plain value stays a plain equality. */
const isDate = field => field?.edmType === 'Edm.Date'
const today = () => temporal.wallNow(temporal.timeZone()) // the day it is for the user
const isCondition = (v, field) => (isDate(field) && (!!dateRange(v) || isNotSpecified(v))) || /[;*<>]|\.\.\./.test(v) || v.startsWith('!')
const COMPARE = /^(<=|>=|<|>)(.+)$/
const COMPARE_OP = { '<': '<', '<=': '<=', '>': '>', '>=': '>=' }

function conditionsToWhere(field, tokens) {
  const column = ref(field.cqlPath)
  const included = []
  const excluded = []
  for (const token of tokens) {
    if (token.startsWith('!')) { excluded.push(token.slice(1)); continue }
    if (isDate(field) && isNotSpecified(token)) { included.push([column, 'is', 'null']); continue }
    const days = isDate(field) ? dateRange(token, today()) : undefined
    if (days) { included.push([{ xpr: [column, '>=', val(days[0]), 'and', column, '<=', val(days[1])] }]); continue }
    const compare = COMPARE.exec(token)
    if (compare) { included.push([column, COMPARE_OP[compare[1]], val(coerce(compare[2], field))]); continue }
    const between = /^(.+)\.\.\.(.+)$/.exec(token) // `a...b`
    if (between) { included.push([{ xpr: [column, '>=', val(coerce(between[1], field)), 'and', column, '<=', val(coerce(between[2], field))] }]); continue }
    const starts = token.startsWith('*')
    const ends = token.endsWith('*') && token.length > 1
    const text = token.replace(/^\*/, '').replace(/\*$/, '')
    if (starts && ends) included.push([{ func: 'contains', args: [column, val(text)] }])
    else if (ends) included.push([{ func: 'startswith', args: [column, val(text)] }])
    else if (starts) included.push([{ func: 'endswith', args: [column, val(text)] }])
    else included.push([column, '=', val(coerce(text, field))])
  }
  const where = []
  const add = part => { if (where.length) where.push('and'); where.push(...part) }
  if (included.length === 1) add(included[0])
  else if (included.length) add([{ xpr: included.flatMap((part, i) => i ? ['or', ...part] : part) }])
  for (const text of excluded) add([column, '!=', val(coerce(text, field))])
  return where
}

/** `$search` is passed through as-is to `.search()` (parameterized by the CQL builder, not string
 *  concatenation) -- there is no element-name whitelisting to do for free text. */
function parseSearch(query) {
  const term = query?.$search
  return typeof term === 'string' && term.trim() ? term.trim() : undefined
}

module.exports = { parseFilters, parseSearch, EDITING_STATUS }
