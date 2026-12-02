const { html, raw } = require('./html')
const ids = require('./ids')
const { filterBar } = require('./filter-bar')
const { table, rowsHtml, isSelectable, growingButton, toolbarIntents, treeMoveButtons, treeExpandButtons } = require('./table')
const { intentAttrs } = require('./field')
const { formatCount } = require('../data/format')
const { canCreate, canDelete, canEdit } = require('../model/edit-capabilities')

/** FE's export control: the Excel button exports at once, its arrow opens the menu of export choices. */
/** The "..." menu of a table toolbar, empty and hidden: the page script moves into it, from the end, the items the toolbar has no
 *  room for (FE's overflow toolbar). */
function toolbarMenu(label) {
  return html`
    <div class="hf-popover hf-more" hidden>
      <button type="button" class="fd-button fd-button--transparent hf-icon-button hf-more__toggle" data-hf-popover-toggle aria-haspopup="menu" aria-expanded="false" aria-label="${label}" title="${label}"><i class="sap-icon--overflow" aria-hidden="true"></i></button>
      <div class="fd-popover__body hf-more__body" role="group"></div>
    </div>`
}

function exportSplitButton(exportUrl, { bundle, t, action = 'export', attrs = html`` }) {
  return html`
    <div class="hf-split-button hf-popover">
      <button type="button" class="fd-button fd-button--transparent hf-icon-button" data-hf-action="${action}" data-hf-export="${exportUrl}"${attrs}
        aria-label="${t(bundle, 'ExportCsv')}" title="${t(bundle, 'ExportCsv')}"><i class="sap-icon--excel-attachment" aria-hidden="true"></i></button>
      <button type="button" class="fd-button fd-button--transparent hf-icon-button hf-split-button__arrow" data-hf-popover-toggle aria-haspopup="true" aria-expanded="false"
        aria-label="${t(bundle, 'OpenMenu')}" title="${t(bundle, 'OpenMenu')}"><i class="sap-icon--slim-arrow-down" aria-hidden="true"></i></button>
      <div class="fd-popover__body"><ul class="hf-popover__list">
        <li><button type="button" class="hf-popover__item" data-hf-action="${action}" data-hf-export="${exportUrl}"${attrs}>${t(bundle, 'Export')}</button></li>
      </ul></div>
    </div>`
}

/** The List Report toolbar (§3.4). Create is a POST that starts a draft (and gets the draft's own URL) for draft
 *  roots and a GET of an empty form for non-draft entities; Create/Delete only appear when the entity allows them.
 *  Original notes: title "{TypeNamePlural} ({count})", spacer, Create (-> `POST`,
 *  navigates into the new draft's OP)/Delete (Delete disabled until the client-side selection
 *  script enables it, §5 `htmx-fiori.js`), and settings icon. */
function toolbar({ typeNamePlural, count, basePath, entitySetPath, bundle, t, edit, locale, tree, intents = [] }) {
  const create = !edit || canCreate(edit)
  const del = !edit || canDelete(edit)
  // a tree table whose nodes can be edited moves them with Cut and Paste, as Fiori elements does
  const move = !!tree && !!edit && canEdit(edit)
  return html`
    <div id="${ids.lrToolbar()}" class="hf-table-toolbar">
      <h2 class="hf-table-toolbar__title"${typeNamePlural ? html`` : raw(' hidden')}>${typeNamePlural || entitySetPath}${tree ? html`` : html` <span class="hf-count">(<span class="hf-count-selected" data-hf-sel-a="${t(bundle, 'Selected')}: " data-hf-sel-b=", ${t(bundle, 'Rows')}: " data-hf-selected-count></span><span id="${ids.lrCount()}">${formatCount(count, locale)}</span>)</span>`}</h2>
      <div class="hf-spacer"></div>
      ${intents.map(col => intentToolbarButton(col, { basePath, entitySetPath, scope: `#${ids.lrTableBody()}` }))}
      ${create ? html`<button class="fd-button fd-button--transparent" aria-label="${t(bundle, 'Create')}"
        hx-post="${basePath}/${entitySetPath}" hx-push-url="false"${tree ? html` hx-include="#${ids.lrTableBody()} .hf-checkbox:checked" data-hf-selection-scope="#${ids.lrTableBody()}" data-hf-selection-max="1"` : html``}
        hx-target="#app" hx-swap="innerHTML show:window:top">${t(bundle, 'Create')}</button>` : html``}
      ${del ? html`<button class="fd-button fd-button--transparent" disabled data-hf-needs-selection="#${ids.lrTableBody()}" aria-label="${t(bundle, 'Delete')}"
        hx-post="${basePath}/${entitySetPath}/$delete" hx-include="#${ids.lrTableBody()}" hx-target="#app" hx-swap="innerHTML show:window:top"
        hx-confirm="${t(bundle, 'ConfirmDeleteSelected')}" data-hf-confirm-one="${t(bundle, 'ConfirmDeleteOne')}" data-hf-confirm-count="#${ids.lrTableBody()} .hf-checkbox:checked"
        data-hf-confirm-title="${t(bundle, 'Delete')}" data-hf-confirm-ok="${t(bundle, 'Delete')}" data-hf-confirm-cancel="${t(bundle, 'Cancel')}" data-hf-confirm-critical>${t(bundle, 'Delete')}</button>` : html``}
      ${move ? treeMoveButtons(tree, { scope: `#${ids.lrTableBody()}`, moveUrl: `${basePath}/${entitySetPath}/$move`, label: key => t(bundle, key) }) : html``}
      <span class="hf-toolbar-separator"></span>
      <button type="button" class="fd-button fd-button--transparent hf-icon-button" disabled data-hf-action="copy" data-hf-needs-selection="#${ids.lrTableBody()}"
        aria-label="${t(bundle, 'Copy')}" title="${t(bundle, 'Copy')}"><i class="sap-icon--copy" aria-hidden="true"></i></button>
      ${tree ? treeExpandButtons(key => t(bundle, key)) : html``}
      <span class="hf-toolbar-separator"></span>
      <button type="button" class="fd-button fd-button--transparent hf-icon-button" data-hf-action="settings"
        aria-label="${t(bundle, 'ViewSettings')}" title="${t(bundle, 'ViewSettings')}"><i class="sap-icon--action-settings" aria-hidden="true"></i></button>
      <span class="hf-toolbar-separator"></span>
      ${exportSplitButton(`${basePath}/${entitySetPath}/$export`, { bundle, t })}
      ${toolbarMenu(t(bundle, 'More'))}
    </div>
  `
}

/** A `DataFieldForIntentBasedNavigation` of the table: a toolbar button that navigates with the selected row as context. With
 *  `RequiresContext` it needs one row selected; without, it is always on and passes no row (a selected row is passed all the same). */
function intentToolbarButton(col, { basePath, entitySetPath, scope }) {
  const needs = col.requiresContext === true
  return html`<button type="button" class="fd-button fd-button--transparent hf-intent"${needs ? html` disabled data-hf-needs-selection="${scope}"` : html``} data-hf-selection-scope="${scope}" data-hf-selection-max="1"
    data-hf-intent-selection="${scope}" data-hf-intent-set="${entitySetPath}" ${intentAttrs(col, { basePath })}>${col.label ?? `${col.semanticObject}-${col.action}`}</button>`
}

/** FE's dynamic-page header expand/collapse + pin buttons, centered on the header's bottom edge. */
function headerToggle() {
  return html`
    <div class="hf-header-toggle">
      <button type="button" class="hf-header-toggle__btn" data-hf-toggle-header aria-label="Collapse Header"><i class="sap-icon--slim-arrow-up" aria-hidden="true"></i></button>
      <button type="button" class="hf-header-toggle__btn" data-hf-pin-header aria-label="Pin Header"><i class="sap-icon--pushpin-off" aria-hidden="true"></i></button>
    </div>`
}

/** Composes the full List Report page (§3.4): dynamic page with variant management, the
 *  collapsible filter-bar header, the toolbar and the table -- or just the table body when this
 *  is a `$table` partial-swap request (sort/search/growing, §routes). */
function listReportFragment(layout, rows, { basePath, entitySetPath, keyNames, count, hasMore, skip, orderBy, query, bundle, t, filterOptions, locale }) {
  const ctx = { basePath, entitySetPath, keyNames, orderBy, skip, hasMore, bundle, t, query, count, locale, loaded: rows.length }
  return html`
    <div class="hf-page hf-page--lr" data-entity-type="${layout.entityType}" data-hf-set="${entitySetPath}">
      <header class="hf-page__header">
        <div class="hf-page__title">
          <div class="hf-vm hf-popover" id="hf-variants" data-hf-default="${t(bundle, 'Standard')}">
            <button type="button" class="hf-vm__button" data-hf-popover-toggle aria-haspopup="true" aria-expanded="false">
              <span class="hf-vm__title" data-hf-variant-title>${t(bundle, 'Standard')}</span>
              <span class="hf-vm__arrow"><i class="sap-icon--slim-arrow-down" aria-hidden="true"></i></span>
            </button>
            <div class="fd-popover__body"><ul class="hf-popover__list" data-hf-variant-list></ul></div>
          </div>
        </div>
        <div class="hf-page__header-content">
          ${raw(filterBar(layout, { basePath, entitySetPath, query, bundle, t, filterOptions }).value)}
        </div>
        ${headerToggle()}
      </header>
      <div class="hf-page__content">
        <div class="hf-table-card" data-hf-view="lr:${entitySetPath}">
          ${raw(toolbar({ typeNamePlural: layout.header.typeNamePlural, count, basePath, entitySetPath, bundle, t, edit: layout.edit, locale, tree: layout.table.hierarchy, intents: toolbarIntents(layout) }).value)}
          ${raw(table(layout, rows, ctx).value)}
        </div>
      </div>
    </div>
  `
}

/** `$table` partial response (§routes: `GET /:Set/$table`): the row markup for the requesting
 *  element's own target (sort/search replace `#lr-table-body` wholesale; growing "More" appends),
 *  plus an `<hx-partial>` that refreshes the toolbar count independently of how the main target
 *  was swapped (§htmx 4 guidance: "Prefer `<hx-partial>` tags ... for multi-region updates"). */
function tablePartial(layout, rows, ctx) {
  return html`${raw(rowsHtml(layout, rows, { ...ctx, selectable: isSelectable(layout) }).value)}${layout.table.hierarchy ? html`` : html`<hx-partial hx-target="#${ids.lrCount()}" hx-swap="innerHTML">${formatCount(ctx.count, ctx.locale)}</hx-partial>`}<hx-partial hx-target="#${ids.lrGrowing()}" hx-swap="outerHTML">${growingButton(ctx.basePath, ctx.entitySetPath, ctx)}</hx-partial>`
}

/** The row below the children of a node that has more of them: it loads the next page and is replaced by it. */
function moreChildrenRow(layout, { level, href, bundle, t }) {
  const colspan = layout.table.columns.length + (isSelectable(layout) ? 1 : 0) + 2
  return html`<tr class="fd-table__row hf-tree-more" data-hf-level="${level}" data-hf-state="leaf">
    <td class="fd-table__cell" colspan="${colspan}">
      <button type="button" class="hf-table__growing-button" hx-get="${href}" hx-target="closest tr" hx-swap="outerHTML"><span class="hf-table__growing-title">${t(bundle, 'More')}</span></button>
    </td></tr>`
}

/** Just the rows (a tree node's children). */
function rowsOnly(layout, rows, ctx) {
  return html`${raw(rowsHtml(layout, rows, { ...ctx, selectable: isSelectable(layout) }).value)}`
}

module.exports = { listReportFragment, tablePartial, toolbar, rowsOnly, moreChildrenRow, exportSplitButton, headerToggle, toolbarMenu }
