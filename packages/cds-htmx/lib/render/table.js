const { html, raw } = require('./html')
const { evaluate } = require('../annotations/expressions')
const { criticalityClass, criticalityIcon, formatAmount, formatNumber, formatBoolean, formatCount, columnValue } = require('../data/format')
const { formatKeys } = require('../keys')
const ids = require('./ids')
const { widthSpec } = require('./column-width')
const { lockMarker } = require('./draft-lock')
const { formatTemporal, zoneName } = require('../data/temporal')
const { temporalInput } = require('./temporal-input')
const { resolveElement } = require('../annotations/edm')
const { canDelete } = require('../model/edit-capabilities')

/** A `UI.DataField`-shaped column's display text for one row. Columns whose `Value` isn't a plain
 *  `$Path` (`col.field.expr`, §list-report.js `valueField()`) have no single property to read --
 *  out of scope for the first rendering pass (`UI.DataFieldForAction`/`ForAnnotation` likewise
 *  render as an action/annotation reference, not a value cell, handled separately below). */
function cellText(col, row) {
  const field = col.field
  if (!field?.cqlPath) return ''
  const value = columnValue(row, field.cqlPath)
  if (value == null) return ''
  if (field.currency) return formatAmount(value, evaluate(field.currency, row))
  if (field.unit) return `${formatNumber(value, field)} ${evaluate(field.unit, row) ?? ''}`.trim()
  if (typeof value === 'boolean') return formatBoolean(value)
  return String(value)
}

/** The columns of the table: the LineItem's, then the properties View Settings can add (hidden until someone does). */
// a DataFieldForIntentBasedNavigation is a button of the table's toolbar, not a column
const isToolbarIntent = col => col.kind === 'UI.DataFieldForIntentBasedNavigation'
const tableColumns = layout => [...layout.table.columns, ...(layout.table.extraColumns ?? [])].filter(col => !isToolbarIntent(col))
const toolbarIntents = layout => layout.table.columns.filter(isToolbarIntent)

const NUMERIC_TYPES = new Set(['cds.Integer', 'cds.Int16', 'cds.Int32', 'cds.Int64', 'cds.Integer64', 'cds.UInt8', 'cds.Decimal', 'cds.DecimalFloat', 'cds.Double'])

/** The type of the CSN element a column shows (decides the formatting), found once per table render. */
function columnType(entityType, col) {
  const path = col.field?.path
  if (!entityType || !path) return undefined
  const element = resolveElement(require('@sap/cds').model, entityType, path)
  return element ? { type: element.type, scale: element.scale } : undefined
}

/** A value the way the user's locale shows it (FE formats with the OData type): grouped numbers with the scale the property has,
 *  dates and times as "Jul 30, 1818" (`data/temporal.js`). A currency or unit is a part of its own, because the table aligns it in a column of its own. */
function cellParts(col, row, { type, locale } = {}) {
  const field = col.field
  if (!field?.cqlPath) return { text: '' }
  const value = columnValue(row, field.cqlPath)
  if (value == null) return { text: '' }
  if (field.currency) {
    const currency = evaluate(field.currency, row)
    const digits = currency ? new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits : 2
    return { text: formatLocaleNumber(value, locale, digits, digits), unit: currency }
  }
  if (field.unit) return { text: formatLocaleNumber(value, locale, field.scale, field.scale ?? 20), unit: evaluate(field.unit, row) ?? '' }
  if (typeof value === 'boolean') return { text: formatBoolean(value) }
  if (NUMERIC_TYPES.has(type?.type) && value !== '' && !Number.isNaN(Number(value))) {
    const scale = field.scale ?? type.scale
    return { text: formatLocaleNumber(value, locale, scale ?? 0, scale ?? 20) }
  }
  if (field.isTimezone) return { text: zoneName(value, locale) }
  const temporal = formatTemporal(value, type?.type ?? field.type, { locale, zone: evaluate(field.timezone, row), short: true })
  return { text: temporal ?? String(value) }
}

function formatLocaleNumber(value, locale, minimum, maximum) {
  const n = Number(value)
  if (Number.isNaN(n)) return String(value)
  try { return new Intl.NumberFormat(locale || 'en', { minimumFractionDigits: minimum, maximumFractionDigits: maximum }).format(n) } catch { return n.toFixed(minimum) }
}

/** FE right-aligns numeric columns (header and cells); the type is taken from the fetched values. */
function isNumericColumn(col, rows) {
  const path = col.field?.cqlPath
  if (!path) return false
  if (col.field.currency || col.field.unit) return true
  const sample = rows.map(r => columnValue(r, path)).find(v => v != null)
  return typeof sample === 'number'
}

const REM = 16
const IMPORTANCE_RANK = { High: 0, Medium: 1, None: 1, Low: 2 }

function importanceRank(importance) {
  const value = typeof importance === 'object' ? importance?.$EnumMember : importance
  return IMPORTANCE_RANK[String(value ?? 'None').split('/').pop()] ?? 1
}

/** `HTML5.CssDefaults.width` in px, if given in rem/em/px. */
function cssWidthPx(width) {
  const m = /^\s*([\d.]+)\s*(rem|em|px)\s*$/.exec(width ?? '')
  if (!m) return undefined
  return m[2] === 'px' ? Number(m[1]) : Number(m[1]) * REM
}

/** Mimics UI5's `autoPopinMode`: columns ranked by `UI.Importance` (then column order) accumulate
 *  their estimated width; a column is hidden once the table is narrower than that running total.
 *  Returns the minimum table width per column index (`undefined` = always visible). */
function columnBreakpoints(columns, rows, { selectable = true } = {}) {
  let total = (selectable ? 2 : 0) * REM + 2.75 * REM // selection + navigation columns
  const order = columns
    .map((col, i) => ({ col, i, rank: importanceRank(col.importance) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
  const result = []
  for (const { col, i } of order) {
    total += cssWidthPx(col.width ?? col.field?.width) ?? (isNumericColumn(col, rows) ? 6 : 18) * REM
    result[i] = i === 0 ? undefined : Math.round(total)
  }
  return result
}

/** Scoped container-query rules hiding the columns `columnBreakpoints()` drops on narrow tables. */
function columnVisibilityStyle(scope, columns, rows, opts) {
  const rules = columnBreakpoints(columns, rows, opts)
    .map((min, i) => min && `@container hf-table (max-width: ${min - 1}px) { ${scope} .hf-col-${i} { display: none; } }`)
    .filter(Boolean)
  return rules.length ? html`<style>${raw(rules.join('\n'))}</style>` : html``
}

function keyValues(keyNames, row) {
  const keys = {}
  for (const name of keyNames) keys[name] = row[name]
  return keys
}

function rowHref(basePath, entitySet, keyNames, row) {
  return `${basePath}/${entitySet}(${formatKeys(keyValues(keyNames, row))})`
}

/** FE's criticality-colored `ObjectStatus` (icon + colored text). */
function objectStatus(cls, text) {
  if (!cls) return html`${text}`
  const icon = criticalityIcon(cls)
  return html`<span class="fd-object-status fd-object-status--${cls}">${icon ? html`<i class="fd-object-status__icon sap-icon--${icon}" role="presentation" aria-hidden="true"></i>` : html``}<span class="fd-object-status__text">${text}</span></span>`
}

function checkbox(label, { name, value } = {}) {
  return html`<input type="checkbox" class="hf-checkbox" aria-label="${label}"${name ? html` name="${name}"` : html``}${value != null ? html` value="${value}"` : html``}>`
}

/** Row selection exists to act on rows (Delete); an entity that can't be deleted gets no checkbox column (FE). */
function isSelectable(layout) {
  return layout.edit ? canDelete(layout.edit) : true
}

function headerCell(col, { basePath, entitySetPath, orderBy, numeric, sortable, index, editing, sortKeys, entityType }) {
  const spec = widthSpec(col, entityType)
  const width = spec ? html` data-hf-width="${JSON.stringify(spec)}"` : html``
  const hide = col.extra ? raw(' hidden data-hf-extra') : html``
  const cls = `fd-table__cell hf-th hf-col-${index}${numeric ? ' hf-cell--end' : ''}`
  if (!sortable || !col.field?.cqlPath || col.kind !== 'UI.DataField') {
    // the columns a paste can fill (editable cells of a section table in a draft)
    const pasteTarget = editing && col.kind === 'UI.DataField' && col.field?.cqlPath && !col.field.cqlPath.includes('.') && !require('./field').isReadOnly(col.field, {}, 'draft')
    // a paged section sorts on the server: its headers say by which property (the column menu asks the section's `$table`)
    const sortKey = sortKeys && col.kind === 'UI.DataField' && col.field?.cqlPath
    return html`<th class="${cls}" role="columnheader"${width}${hide}${sortKey ? html` data-hf-sort="${col.field.cqlPath}" data-hf-label="${col.label ?? col.field.label ?? ''}"` : html``}${pasteTarget ? html` data-hf-paste-path="${col.field.path}"` : html``}><span class="hf-th__text">${col.label ?? col.field?.label ?? ''}</span>${editing && col.field && require('./field').isMandatory(col.field, {}) ? html`<span class="hf-field__required" aria-hidden="true">*</span>` : html``}</th>`
  }
  const path = col.field.cqlPath
  const label = col.label ?? col.field.label ?? ''
  const isCurrent = orderBy?.path === path
  const nextDesc = isCurrent ? !orderBy.desc : false
  const sortParam = `${path}${nextDesc ? ' desc' : ''}`
  return html`<th class="${cls}" role="columnheader"${width}${hide} data-hf-sort="${path}" data-hf-label="${label}" ${isCurrent ? raw(`aria-sort="${orderBy.desc ? 'descending' : 'ascending'}"`) : html``}>
    <a class="hf-th__text hf-th__sort" href="#"
       hx-get="${basePath}/${entitySetPath}/$table?$orderby=${encodeURIComponent(sortParam)}"
       hx-target="#${ids.lrTableBody()}" hx-swap="innerHTML">${label}${isCurrent ? html` <i class="sap-icon--${orderBy.desc ? 'sort-descending' : 'sort-ascending'}" aria-hidden="true"></i>` : html``}</a>
  </th>`
}

/** A section table's cell while the draft is edited (FE: every editable DataField column is an input in
 *  the row). Changes are PATCHed to the child's own draft; the cell has its own message key
 *  (`nav(rowKey).property`) so a value state can be shown on exactly this cell. */
function editCell(col, row, { rowPath, rowKey, cls, numeric, node = html``, locale }) {
  const { isMandatory } = require('./field')
  const field = col.field
  const path = field.path
  const id = `cell-${ids.sanitize(rowKey)}--${ids.sanitize(path)}`
  const mandatory = isMandatory(field, row)
  const common = html`id="${id}" name="${path}"${mandatory ? raw(' required') : html``}
      hx-patch="${rowPath}/$field/${path}" hx-trigger="change" hx-include="this" hx-push-url="false" hx-swap="none"
      hx-headers:inherited:append='{"X-Hf-Source":"${id}"}' aria-label="${field.label}"`
  const input = temporalInput(field, row, row[field.cqlPath], { common, locale })
    ?? html`<input type="text" class="fd-input${numeric ? ' hf-input--end' : ''}" ${common} value="${row[field.cqlPath] ?? ''}">`
  return html`<td class="${cls}" data-hf-field="${rowKey}.${path}"><span class="hf-cell-with-node">${node}
    ${input}
    <span class="hf-field__message" role="alert"></span></span>
  </td>`
}

/** The tree table's node control in the first column: indentation by level, then the expand/collapse arrow
 *  (or the space of one for a leaf). Expanding is done by the page script, which asks `$children` for the rows. */
function treeNode({ level, state }, { bundle, t }) {
  const expanded = state === 'expanded'
  return html`<span class="hf-tree-node" style="--hf-level:${level}">${state === 'leaf'
    ? html`<span class="hf-tree-spacer"></span>`
    : html`<button type="button" class="hf-tree-toggle" aria-expanded="${expanded}" aria-label="${t(bundle, expanded ? 'CollapseNode' : 'ExpandNode')}"><i class="${expanded ? 'sap-icon--navigation-down-arrow' : 'sap-icon--navigation-right-arrow'}" aria-hidden="true"></i></button>`}</span>`
}

function dataCell(col, row, { bundle, t, isSemanticKey, numeric, index, edit, rowKey, tree, type, locale, rowPath } = {}) {
  const cls = `fd-table__cell hf-col-${index}${numeric ? ' hf-cell--end' : ''}${isSemanticKey ? ' hf-semantic-key' : ''}`
  if (col.hidden && evaluate(col.hidden, row) === true) return html`<td class="${cls}"></td>`
  if (col.kind === 'UI.DataFieldForAction' || col.kind === 'UI.DataFieldForAnnotation') {
    return html`<td class="${cls}"></td>` // toolbar/inline actions and DataPoint/Chart cells: Phase 4+ (object page) territory for the rendering, revisited for inline table use later
  }
  if (edit && col.kind === 'UI.DataField' && col.field?.cqlPath && !col.field.cqlPath.includes('.')) {
    const { isReadOnly } = require('./field')
    if (!isReadOnly(col.field, row, 'draft')) return editCell(col, row, { rowPath: edit.rowPath(row), rowKey, cls, numeric, locale, node: tree && index === 0 ? treeNode(tree, { bundle, t }) : html`` })
  }
  const { text, unit } = cellParts(col, row, { type, locale })
  const badge = isSemanticKey ? draftStatusBadge(row, bundle, t, locale) : html``
  const crit = col.criticality ? criticalityClass(evaluate(col.criticality, row)) : ''
  // an amount and its currency or unit sit side by side, the unit in a slot of its own so the amounts of all rows line up
  // a DataFieldWithIntentBasedNavigation: the value is a link to the intent, the row is its context (the click must not open the row)
  const fieldRender = require('./field')
  const linked = fieldRender.isIntentLink(col) && rowPath && text !== '' ? fieldRender.intentLink(col, text, rowPath) : null
  const semantic = !linked && col.field?.semanticObject && text !== '' && !edit ? fieldRender.semanticLink(col.field, text, String(columnValue(row, col.field.cqlPath))) : null
  const content = linked ?? semantic ?? (unit && !crit ? html`<span class="hf-amount"><span class="hf-amount__value">${text}</span><span class="hf-amount__unit">${unit}</span></span>` : objectStatus(crit, unit ? `${text} ${unit}` : text))
  return html`<td class="${cls}"${col.extra ? raw(' hidden') : html``}>${tree && index === 0 ? treeNode(tree, { bundle, t }) : html``}${content}${raw(badge.value)}</td>`
}

/** A draft-root row's "Draft" (own draft shown in place of the active row, FE's "All" default view)
 *  or "Locked" (another draft exists on this active row) status, under the first column (§3.4 List
 *  Report checklist). Another user's draft is "Unsaved changes by <name>" (the holder's `InProcessByUserDescription`, else the user id, as FE),
 *  "Unsaved Changes by Another User" only when the holder cannot be read; the marker opens a popover (`draft-lock.js`). */
function draftStatusBadge(row, bundle, t, locale) {
  if (!bundle) return html``
  if (row.IsActiveEntity === false) {
    return html`<div class="hf-draft-indicator"><span class="fd-object-status fd-object-status--informative">${t(bundle, 'Draft')}</span></div>`
  }
  if (row.HasDraftEntity === true) {
    // your own draft is "Draft" (the active row stands in for it), somebody else's locks the object
    if (row._draftOwn !== true) return html`<div class="hf-draft-indicator">${lockMarker(row, { bundle, t, locale, withText: true })}</div>`
    return html`<div class="hf-draft-indicator"><span class="fd-object-status fd-object-status--informative">${t(bundle, 'Draft')}</span></div>`
  }
  return html``
}

/** Stable DOM id of a List Report row, from its key values (`ids.js`), so a pushed side effect
 *  can address exactly one row. */
function rowId(keyNames, row) {
  return ids.lrRow(keyNames.map(name => row[name]).join('-'))
}

function rowMarkup(layout, row, { basePath, entitySetPath, keyNames, bundle, t, numeric, selectable, edit, types = tableColumns(layout).map(col => columnType(layout.entityType, col)), locale }) {
  const href = rowHref(basePath, entitySetPath, keyNames, row)
  const rowKey = edit ? `${edit.nav}(${formatKeys(keyValues(keyNames, row))})` : undefined
  const hierarchy = layout.table.hierarchy
  const tree = hierarchy ? { level: row._level ?? 0, state: row._state ?? 'leaf' } : undefined
  // The manifest's routing decides whether a row opens a page (no route for the navigation = FE shows no arrow either)
  const navigable = layout.navigable !== false
  return html`
    <tr id="${rowId(keyNames, row)}" class="fd-table__row${navigable ? ' fd-table__row--activable fd-table__row--hoverable' : ''}"${tree ? html` data-hf-level="${tree.level}" data-hf-state="${tree.state}" data-hf-node="${row[hierarchy.nodeProperty]}"${row._loaded ? raw(' data-hf-loaded') : html``}` : html``}
        ${navigable ? html`hx-get="${href}" hx-trigger="click" hx-target="#app" hx-push-url="true" hx-swap="innerHTML show:window:top"` : html``}>
      ${selectable ? html`<td class="fd-table__cell fd-table__cell--checkbox">${checkbox('Select row', { name: 'keys', value: formatKeys(keyValues(keyNames, row)) })}</td>` : html``}
      ${tableColumns(layout).map((col, i) => dataCell(col, row, { bundle, t, isSemanticKey: !!layout.semanticKey?.includes(col.field?.path), numeric: numeric[i], index: i, edit, rowKey, tree, type: types[i], locale, rowPath: { basePath, entitySetPath: `${entitySetPath}(${formatKeys(keyValues(keyNames, row))})` } }))}
      <td class="fd-table__cell hf-col-nav">
        ${navigable ? html`<i class="sap-icon--navigation-right-arrow" aria-hidden="true"></i>` : html``}
      </td>
      <td class="fd-table__cell hf-col-fill"></td>
    </tr>`
}

/** Renders just the `<tr>` rows (no wrapping `<tbody>`) -- used both inline in the full table and
 *  as the `$table` partial-swap payload for sort/search/growing (§routes: `GET /:Set/$table`),
 *  where the requesting element targets `#lr-table-body` directly with `innerHTML` (replace, for
 *  sort/search/Go) or `beforeend` (append, for growing "More"). */
function rowsHtml(layout, rows, { basePath, entitySetPath, keyNames, bundle, t, selectable = true, edit, locale }) {
  if (!rows.length) {
    return html`<tr class="hf-table__nodata"><td class="fd-table__cell" colspan="${tableColumns(layout).length + (selectable ? 3 : 2)}">${t(bundle, 'NoDataFound')}</td></tr>`
  }
  const numeric = tableColumns(layout).map(col => isNumericColumn(col, rows))
  const types = tableColumns(layout).map(col => columnType(layout.entityType, col))
  return html`${rows.map(row => rowMarkup(layout, row, { basePath, entitySetPath, keyNames, bundle, t, numeric, selectable, edit, types, locale }))}`
}

/** The growing trigger under the table (UI5 `growing`): "More" with the `[ loaded / total ]` description FE shows.
 *  It is always rendered as the `#lr-growing` container -- empty once everything is loaded -- so every `$table`
 *  response can replace it and the next click asks for the rows after the ones now on the page. */
function growingButton(basePath, entitySetPath, { skip, hasMore, loaded, count, bundle, t, query, locale }) {
  if (!hasMore) return html`<div id="${ids.lrGrowing()}" class="hf-table__growing"></div>`
  const params = new URLSearchParams({ ...query, $skip: String(skip) })
  return html`
    <div id="${ids.lrGrowing()}" class="hf-table__growing">
      <button type="button" class="hf-table__growing-button"
        hx-get="${basePath}/${entitySetPath}/$table?${params.toString()}"
        hx-target="#${ids.lrTableBody()}" hx-swap="beforeend">
        <span class="hf-table__growing-title">${t(bundle, 'More')}</span>
        <span class="hf-table__growing-info">[ ${formatCount(loaded ?? skip, locale)} / ${formatCount(count, locale)} ]</span>
      </button>
    </div>`
}

/** The More button of a table section (its twin is the List Report's `growingButton`): the same `[ loaded / total ]`, asking the
 *  section's own `$table` for the rows after the ones shown. `query` carries the search and sort it was loaded with. */
function sectionGrowing(sectionId, tableUrl, { skip, hasMore, count, bundle, t, query, locale }) {
  if (!hasMore) return html`<div id="${sectionId}-growing" class="hf-table__growing"></div>`
  const params = new URLSearchParams({ ...query, $skip: String(skip) })
  return html`
    <div id="${sectionId}-growing" class="hf-table__growing">
      <button type="button" class="hf-table__growing-button" hx-get="${tableUrl}?${params.toString()}" hx-target="#${sectionId}-body" hx-swap="beforeend">
        <span class="hf-table__growing-title">${t(bundle, 'More')}</span>
        <span class="hf-table__growing-info">[ ${formatCount(skip, locale)} / ${formatCount(count, locale)} ]</span>
      </button>
    </div>`
}

/** Header row shared by the List Report table and Object Page table sections. */
function tableHead(columns, rows, { basePath, entitySetPath, orderBy, selectable = true, sortable = true, editing = false, sortKeys = false, entityType } = {}) {
  return html`
    <thead>
      <tr class="fd-table__row" role="row">
        ${selectable ? html`<th class="fd-table__cell fd-table__cell--checkbox" role="columnheader">${checkbox('Select all')}</th>` : html``}
        ${columns.map((col, index) => headerCell(col, { basePath, entitySetPath, orderBy, sortable, index, numeric: isNumericColumn(col, rows), editing, sortKeys, entityType }))}
        <th class="fd-table__cell hf-col-nav" role="columnheader"></th>
        <th class="fd-table__cell hf-col-fill" aria-hidden="true"></th>
      </tr>
    </thead>`
}

/** The toolbar buttons of a tree table whose nodes can be moved, as Fiori elements has them: Cut and Paste (Paste stays off until something was cut),
 *  and Move Up / Move Down when the hierarchy has a `ChangeNextSiblingAction`. `scope` is the selector of the table's rows (the selection the buttons
 *  work on), `moveUrl` the `$move` route, `label(key)` the text. `htmx-fiori.js` enables and handles them. */
function treeMoveButtons(hierarchy, { scope, moveUrl, label }) {
  const button = (attrs, key) => html`<button type="button" class="fd-button fd-button--transparent" disabled ${attrs} data-hf-selection-max="1" aria-label="${label(key)}">${label(key)}</button>`
  return html`
      ${button(html`data-hf-tree-cut data-hf-needs-selection="${scope}"`, 'Cut')}
      ${button(html`data-hf-tree-paste="${moveUrl}" data-hf-selection-scope="${scope}"`, 'Paste')}
      ${hierarchy.siblingAction ? ['Up', 'Down'].map(dir => button(html`data-hf-tree-sibling="${dir.toLowerCase()}" data-hf-sibling-url="${moveUrl}" data-hf-sibling-roots="${hierarchy.rootSiblings !== false}" data-hf-needs-selection="${scope}"`, 'Move' + dir)) : html``}`
}

/** Expand / Collapse Entire Tree: icon buttons behind a separator (`htmx-tables.js` opens and closes every node). */
function treeExpandButtons(label) {
  const button = (attr, icon, key) => html`<button type="button" class="fd-button fd-button--transparent hf-icon-button" ${attr} aria-label="${label(key)}" title="${label(key)}"><i class="sap-icon--${icon}" aria-hidden="true"></i></button>`
  return html`<span class="hf-toolbar-separator"></span>
      ${button(html`data-hf-tree-collapse-all`, 'collapse-all', 'CollapseAll')}
      ${button(html`data-hf-tree-expand-all`, 'expand-all', 'ExpandAll')}`
}


/** What the page script needs to expand a node: where its children come from (`$children`, with the hierarchy's qualifier). */
function treeAttributes(layout, basePath, entitySetPath) {
  const hierarchy = layout.table.hierarchy
  return hierarchy ? html` data-hf-tree="${basePath}/${entitySetPath}/$children?hq=${encodeURIComponent(hierarchy.qualifier)}"` : html``
}

/** The `fd-table` itself (§3.4 List Report checklist): checkbox column, sortable header cells,
 *  activable/hoverable rows with a navigation arrow cell. */
function table(layout, rows, ctx) {
  const { basePath, entitySetPath, orderBy } = ctx
  const selectable = isSelectable(layout)
  return html`
    ${columnVisibilityStyle(`#${ids.lrTable()}`, layout.table.columns, rows, { selectable })}
    <table id="${ids.lrTable()}" class="fd-table hf-table${layout.semanticKey?.length ? ' hf-table--semantic' : ''}" role="${layout.table.hierarchy ? 'treegrid' : 'table'}"${treeAttributes(layout, basePath, entitySetPath)}>
      ${tableHead(tableColumns(layout), rows, { basePath, entitySetPath, orderBy, selectable, entityType: layout.entityType })}
      <tbody id="${ids.lrTableBody()}">${raw(rowsHtml(layout, rows, { ...ctx, selectable }).value)}</tbody>
    </table>
    ${growingButton(basePath, entitySetPath, ctx)}
  `
}

module.exports = { toolbarIntents, tableColumns, table, treeAttributes, treeMoveButtons, treeExpandButtons, growingButton, sectionGrowing, tableHead, isSelectable, rowsHtml, rowMarkup, rowId, isNumericColumn, cellText, rowHref, keyValues, objectStatus, columnBreakpoints, columnVisibilityStyle, draftStatusBadge }
