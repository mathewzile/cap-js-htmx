document.addEventListener('htmx:error', e => console.error('htmx error', e.detail))

// ---------- the event stream is opened only while the page shown asks for it ----------
// Every page carries `#hf-live` (data-hf-live=1 when the entity has Common.SideEffects). Pages without such
// side effects hold no connection (browsers allow only ~6 per origin on HTTP/1.1, and each one costs the server a socket).
function hfSyncStream() {
  const wanted = document.getElementById('hf-live')?.dataset.hfLive === '1'
  const open = document.getElementById('sse')
  if (!wanted && open) open.remove() // the extension closes the EventSource when the element is cleaned up
  if (wanted && !open) {
    let url
    try { url = JSON.parse(document.getElementById('hf-sse')?.textContent || 'null')?.url } catch { /* no stream info */ }
    if (!url) return
    const el = document.createElement('div')
    el.id = 'sse'
    el.setAttribute('hx-sse:connect', url)
    el.setAttribute('hx-swap', 'none')
    // the extension closes the stream of a hidden tab by default; the page stays registered (and live) in the background, like a WebSocket
    el.setAttribute('hx-config', '{"sse":{"pauseOnBackground":false}}')
    ;(document.querySelector('.hf-root') || document.body).append(el)
    htmx.process(el)
  }
}
document.addEventListener('DOMContentLoaded', hfSyncStream)
document.addEventListener('hf:ready', hfSyncStream) // the shell (a page the plugin does not own) loads these scripts after DOMContentLoaded
document.addEventListener('htmx:after:swap', hfSyncStream)

// ---------- the page header: collapse, pin, and the snapping of a scrolled Object Page ----------
/** The arrow says what a click does: it collapses a header whose content shows, and expands one that is collapsed or snapped. */
function hfHeaderArrow(page) {
  const button = page.querySelector('[data-hf-toggle-header]')
  if (!button) return
  const hidden = page.classList.contains('hf-page--collapsed') || (page.classList.contains('hf-page--snapped') && !page.classList.contains('hf-page--pinned'))
  button.setAttribute('aria-label', hidden ? 'Expand Header' : 'Collapse Header')
  button.querySelector('i').className = hidden ? 'sap-icon--slim-arrow-down' : 'sap-icon--slim-arrow-up'
}

const hfScrollTopOf = page => {
  for (let node = page.parentElement; node; node = node.parentElement) if (node.scrollTop) return node.scrollTop
  return 0
}

document.addEventListener('click', e => {
  const toggle = e.target.closest('[data-hf-toggle-header]')
  if (toggle) {
    const page = toggle.closest('.hf-page')
    if (page.classList.contains('hf-page--snapped') && !page.classList.contains('hf-page--collapsed') && !page.classList.contains('hf-page--pinned')) {
      page.classList.remove('hf-page--snapped') // expand a header the scrolling took away; it stays until the page is scrolled on
      page.dataset.hfHeldAt = hfScrollTopOf(page)
    } else {
      page.classList.remove('hf-page--snapped')
      page.classList.toggle('hf-page--collapsed')
    }
    hfHeaderArrow(page)
    return
  }
  const pin = e.target.closest('[data-hf-pin-header]')
  if (pin) {
    const page = pin.closest('.hf-page')
    const pinned = page.classList.toggle('hf-page--pinned')
    pin.querySelector('i').className = pinned ? 'sap-icon--pushpin-on' : 'sap-icon--pushpin-off'
    hfHeaderArrow(page)
  }
})

// Scrolling an Object Page that has header content takes the content away (FE's dynamic page snaps its header), unless the header is
// pinned; back at the top it is there again. The two thresholds differ so it does not flicker when the page gets shorter by the header.
document.addEventListener('scroll', e => {
  const scroller = e.target === document ? document.scrollingElement : e.target
  const page = scroller?.querySelector?.('.hf-page--op') // the element that scrolls contains the page; a list that scrolls inside it does not
  if (!page?.querySelector('.hf-op-header__content') || page.classList.contains('hf-page--collapsed')) return
  const top = scroller.scrollTop
  if (page.dataset.hfHeldAt !== undefined) {
    if (Math.abs(top - Number(page.dataset.hfHeldAt)) < 80 && top >= 4) return
    delete page.dataset.hfHeldAt
  }
  if (top > 80) page.classList.add('hf-page--snapped')
  else if (top < 4) page.classList.remove('hf-page--snapped')
  hfHeaderArrow(page)
}, true)

// ---------- table toolbars: what does not fit goes into the "..." menu, from the end, as FE's overflow toolbar does ----------
function hfFitToolbar(toolbar) {
  const more = toolbar.querySelector(':scope > .hf-more')
  if (!more || more.classList.contains('is-open')) return // an open menu is not rearranged under the pointer
  const body = more.querySelector('.hf-more__body')
  while (body.firstChild) toolbar.insertBefore(body.firstChild, more)
  more.hidden = true
  const excess = () => toolbar.scrollWidth - toolbar.clientWidth
  if (!toolbar.clientWidth || excess() <= 1) return
  more.hidden = false
  // measured once and then moved in one go: a layout per moved item is what makes an opening column stutter
  let over = excess()
  const gap = parseFloat(getComputedStyle(toolbar).columnGap) || 0
  const items = [...toolbar.children].filter(child => child !== more && !child.matches('.hf-table-toolbar__title, .hf-section__title, .hf-spacer'))
  const widths = items.map(item => {
    const style = getComputedStyle(item)
    return item.offsetWidth ? item.offsetWidth + parseFloat(style.marginLeft) + parseFloat(style.marginRight) + gap : 0
  })
  let first = items.length
  while (first > 0 && over > 1) over -= widths[--first]
  body.append(...items.slice(first))
}

const hfToolbarWatch = new ResizeObserver(entries => {
  for (const toolbar of new Set(entries.map(entry => entry.target.closest('.hf-table-toolbar')))) if (toolbar) hfFitToolbar(toolbar)
})
const hfWatched = new WeakSet()
function hfFitToolbars() {
  for (const toolbar of document.querySelectorAll('.hf-table-toolbar')) {
    // the toolbar changes with the width of the page, its title with the counts
    for (const node of [toolbar, toolbar.querySelector(':scope > .hf-table-toolbar__title, :scope > .hf-section__title')]) {
      if (node && !hfWatched.has(node)) {
        hfWatched.add(node)
        hfToolbarWatch.observe(node)
      }
    }
  }
}
// A new toolbar is fitted by the observer, which runs after the browser has laid the page out. A swap can also change the items of a
// toolbar that stays: those are measured a frame later, not inside the swap (measuring there ends a column's opening animation).
function hfRefitToolbars() {
  hfFitToolbars()
  requestAnimationFrame(() => requestAnimationFrame(() => document.querySelectorAll('.hf-table-toolbar').forEach(hfFitToolbar)))
}
document.addEventListener('DOMContentLoaded', hfRefitToolbars)
document.addEventListener('hf:ready', hfRefitToolbars)
document.addEventListener('htmx:after:swap', hfRefitToolbars)
document.fonts?.ready.then(hfRefitToolbars)

// The hash is the app's route in the shell (and the launchpad's), so an anchor bar tab is not a link to an element: it scrolls to
// the section. In the capture phase on window, ahead of any other listener (the launchpad treats a click on a hash link as a
// navigation to an intent, "#op-section--X could not be resolved") and the link itself never navigates.
window.addEventListener('click', e => {
  const tab = e.target.closest?.('.hf-anchor-bar__tab')
  if (!tab) return
  e.preventDefault()
  e.stopImmediatePropagation()
  for (const t of tab.parentElement.children) t.classList.toggle('is-selected', t === tab)
  const section = document.getElementById(tab.getAttribute('href').slice(1))
  const still = document.documentElement.classList.contains('hf-no-motion') || tab.closest('.hf-no-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches
  section?.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' })
}, true)

// "Select all" checkbox in a table header toggles every row checkbox of that table
document.addEventListener('change', e => {
  const box = e.target
  if (!box.classList?.contains('hf-checkbox') || !box.closest('thead')) return
  for (const row of box.closest('table').querySelectorAll('tbody .hf-checkbox')) row.checked = box.checked
})

// ---------- confirmation dialog (instead of window.confirm) ----------
// Elements keep their `hx-confirm="<text>"`; htmx asks via `htmx:confirm` and we answer with a UI
// dialog. `{count}` in the text is replaced by the number of ticked rows (List Report Delete).
// Optional data attributes: data-hf-confirm-title / -ok / -cancel, data-hf-confirm-critical.
/** Closes a modal overlay (dialog or message box) the way FE does: it fades and shrinks away (`.is-closing`, see the CSS) and is
 *  removed when that animation ends; without animation (`sap.htmx.animations: none`, reduced motion) it goes at once. */
function hfDismiss(overlay) {
  if (!overlay?.isConnected || overlay.classList.contains('is-closing')) return
  overlay.classList.add('is-closing')
  const box = overlay.firstElementChild
  const seconds = box ? parseFloat(getComputedStyle(box).animationDuration) || 0 : 0
  if (!seconds) return overlay.remove()
  const done = () => overlay.remove()
  box.addEventListener('animationend', done, { once: true })
  setTimeout(done, seconds * 1000 + 150) // in case the animation never ends (a hidden tab)
}

function hfConfirmDialog({ title, text, ok, cancel, critical }) {
  return new Promise(resolve => {
    document.querySelectorAll('.hf-overlay.is-closing').forEach(o => o.remove()) // a dialog still on its way out makes way for this one
    const overlay = document.createElement('div')
    overlay.className = 'hf-overlay'
    overlay.innerHTML = `
      <div class="fd-message-box fd-message-box--active hf-message-box" role="alertdialog" aria-modal="true" aria-labelledby="hf-confirm-title" aria-describedby="hf-confirm-text" tabindex="-1">
        <div class="fd-message-box__content">
          <header class="fd-bar fd-bar--header fd-message-box__header"><div class="fd-bar__left"><div class="fd-bar__element"><h1 class="fd-title fd-title--h5" id="hf-confirm-title"></h1></div></div></header>
          <section class="fd-message-box__body" id="hf-confirm-text"></section>
          <footer class="fd-bar fd-bar--footer fd-message-box__footer"><div class="fd-bar__right">
            <div class="fd-bar__element"><button type="button" class="fd-button fd-button--emphasized fd-message-box__decisive-button" data-hf-ok></button></div>
            <div class="fd-bar__element"><button type="button" class="fd-button fd-button--transparent fd-message-box__decisive-button" data-hf-cancel></button></div>
          </div></footer>
        </div>
      </div>`
    overlay.querySelector('#hf-confirm-title').textContent = title
    overlay.querySelector('#hf-confirm-text').textContent = text
    const okButton = overlay.querySelector('[data-hf-ok]')
    okButton.textContent = ok
    if (critical) { // FE asks about what cannot be taken back in a warning message box: the icon and a colored line under the title
      overlay.firstElementChild.classList.add('hf-message-box--warning')
      overlay.querySelector('#hf-confirm-title').before(Object.assign(document.createElement('i'), { className: 'sap-icon--message-warning hf-message-box__icon', ariaHidden: 'true' }))
    }
    overlay.querySelector('[data-hf-cancel]').textContent = cancel
    const previous = document.activeElement
    const close = result => {
      document.removeEventListener('keydown', onKey, true)
      hfDismiss(overlay)
      previous?.focus?.()
      resolve(result)
    }
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(false) }
    }
    overlay.addEventListener('click', e => {
      if (e.target.closest('[data-hf-ok]')) close(true)
      else if (e.target.closest('[data-hf-cancel]') || e.target === overlay) close(false)
    })
    document.addEventListener('keydown', onKey, true)
    ;(document.getElementById('dialogs') || document.body).appendChild(overlay)
    okButton.focus()
  })
}

document.addEventListener('htmx:confirm', async e => {
  const elt = e.target
  const text = e.detail?.ctx?.confirm
  if (!text) return
  e.preventDefault() // we answer, not window.confirm
  if (elt.dataset.hfConfirmPopover != null) {
    if (hfDraftUntouched()) return e.detail.issueRequest()
    const yes = await hfConfirmPopover(elt, { text, ok: elt.dataset.hfConfirmOk || elt.textContent.trim() })
    return yes ? e.detail.issueRequest() : e.detail.dropRequest()
  }
  const ticked = elt.dataset.hfConfirmCount != null ? [...document.querySelectorAll(elt.dataset.hfConfirmCount)] : []
  const count = ticked.length
  // FE names the object when one is selected ("Delete object Jane Eyre?"), else asks about "the selected objects"
  const first = count === 1 && elt.dataset.hfConfirmOne
    ? ticked[0].closest('tr')?.querySelector('td:not(.fd-table__cell--checkbox)')?.textContent.replace(/\s+/g, ' ').trim()
    : ''
  const confirmed = await hfConfirmDialog({
    title: elt.dataset.hfConfirmTitle || elt.textContent.trim(),
    text: first ? elt.dataset.hfConfirmOne.replace('{0}', first) : text.replace('{count}', count),
    ok: elt.dataset.hfConfirmOk || elt.textContent.trim(),
    cancel: elt.dataset.hfConfirmCancel || 'Cancel',
    critical: elt.dataset.hfConfirmCritical != null
  })
  if (confirmed) e.detail.issueRequest()
  else e.detail.dropRequest()
})

// ---------- popovers (draft indicator) ----------
function hfClosePopovers(except) {
  for (const body of document.querySelectorAll('.hf-popover.is-open')) {
    if (body === except) continue
    body.classList.remove('is-open')
    body.querySelector('[data-hf-popover-toggle]')?.setAttribute('aria-expanded', 'false')
  }
}

function hfTogglePopover(e) {
  const toggle = e.target.closest('[data-hf-popover-toggle]')
  // typing in the search, or opening a menu, inside the "..." menu of a toolbar keeps that menu open
  if (!toggle && e.target.closest('.hf-more__body') && e.target.closest('.hf-section-search, .hf-split-button')) return
  const popover = toggle?.closest('.hf-popover')
  hfClosePopovers(popover)
  if (!popover) return
  const open = popover.classList.toggle('is-open')
  toggle.setAttribute('aria-expanded', String(open))
}
document.addEventListener('click', hfTogglePopover)
// the "unsaved changes" marker of a table row: its click opens the popover and does not open the row (the capture phase gets there first)
document.addEventListener('click', e => {
  if (!e.target.closest('.hf-draft-lock')) return
  e.stopPropagation()
  hfTogglePopover(e)
}, true)
document.addEventListener('keydown', e => { if (e.key === 'Escape') hfClosePopovers() })
document.addEventListener('htmx:after:swap', () => hfClosePopovers())

// ---------- row selection: Delete buttons are enabled while rows of their table are ticked ----------
// A button names the container it works on (data-hf-needs-selection="#section"), so the List Report and the
// Object Page sections each have their own.
// `data-hf-selection-max="1"` adds an upper limit (a tree's Create and Cut work on one node at most; its scope is the same container,
// named by data-hf-selection-scope when the button needs no selection). `data-hf-tree-paste` is also off until a node was cut.
function hfSyncSelection() {
  for (const button of document.querySelectorAll('[data-hf-needs-selection], [data-hf-selection-max]')) {
    const scope = document.querySelector(button.dataset.hfNeedsSelection || button.dataset.hfSelectionScope) || document
    const ticked = scope.querySelectorAll('tbody .hf-checkbox:checked').length
    const max = button.dataset.hfSelectionMax
    button.disabled = (button.hasAttribute('data-hf-needs-selection') && ticked === 0)
      || (max !== undefined && ticked > Number(max))
      || (button.hasAttribute('data-hf-tree-paste') && !hfCut)
  }
  // Move Up / Move Down need a sibling to pass (and the top level may be fixed: ChangeSiblingForRootsSupported = false)
  for (const button of document.querySelectorAll('[data-hf-tree-sibling]')) {
    if (button.disabled) continue
    const row = document.querySelector(button.dataset.hfNeedsSelection)?.querySelector('tbody .hf-checkbox:checked')?.closest('tr')
    if (!row?.dataset.hfNode) { button.disabled = true; continue }
    const list = hfSiblings(row), at = list.indexOf(row)
    button.disabled = (button.dataset.hfTreeSibling === 'up' ? at < 1 : at >= list.length - 1) || (!hfParentOf(row) && button.dataset.hfSiblingRoots === 'false')
  }
  // the table title counts what is ticked
  for (const toolbar of document.querySelectorAll('.hf-table-toolbar')) {
    const scope = toolbar.closest('.hf-table-card, .hf-section--table')
    const ticked = scope ? scope.querySelectorAll('tbody .hf-checkbox:checked').length : 0
    toolbar.classList.toggle('has-selection', ticked > 0)
    const out = toolbar.querySelector('[data-hf-selected-count]')
    if (out) {
      out.dataset.n = ticked
      out.dataset.c = toolbar.querySelector('[id$="-count"]')?.textContent.replace(/[()s]/g, '') ?? ''
    }
  }
}
document.addEventListener('change', e => {
  const box = e.target
  if (!box.classList?.contains('hf-checkbox')) return
  hfSyncSelection()
})
document.addEventListener('htmx:after:swap', hfSyncSelection)

// ---------- tree table: Cut and Paste move a node ----------
// As in Fiori elements: Cut works on one selected node, clears the selection and starts paste mode (the node is shown dimmed); Paste then
// puts it below the one selected node, or at the top level when none is selected (it is off when several are). The move itself is the
// server's (`$move`), which answers with the List Report showing the node in its new place.
let hfCut = null // { keys }: the key of the node that was cut, as its row's checkbox holds it
function hfMarkCut() {
  for (const row of document.querySelectorAll('tr.hf-row--cut')) row.classList.remove('hf-row--cut')
  if (!hfCut) return
  for (const box of document.querySelectorAll('tbody .hf-checkbox')) if (box.value === hfCut.keys) box.closest('tr')?.classList.add('hf-row--cut')
}
document.addEventListener('click', e => {
  const cut = e.target.closest?.('[data-hf-tree-cut]')
  if (cut && !cut.disabled) {
    const ticked = document.querySelectorAll(`${cut.dataset.hfNeedsSelection} .hf-checkbox:checked`)
    if (ticked.length !== 1) return
    hfCut = { keys: ticked[0].value }
    ticked[0].checked = false
    hfMarkCut()
    hfSyncSelection()
    return
  }
  const paste = e.target.closest?.('[data-hf-tree-paste]')
  if (paste && !paste.disabled && hfCut) {
    const ticked = document.querySelectorAll(`${paste.dataset.hfSelectionScope} .hf-checkbox:checked`)
    const parentRow = ticked.length === 1 ? ticked[0].closest('tr') : null
    const parent = parentRow?.dataset.hfNode ?? ''
    // FE does nothing when the node is pasted below itself or one of its own nodes: the rows of its subtree are the ones below it
    // in the table, deeper than it (only loaded rows can be ticked)
    const cutRow = [...document.querySelectorAll('tbody .hf-checkbox')].find(box => box.value === hfCut.keys)?.closest('tr')
    if (parentRow && cutRow && hfInside(cutRow, parentRow)) { hfCut = null; hfMarkCut(); hfSyncSelection(); return }
    paste.setAttribute('hx-vals', JSON.stringify({ keys: hfCut.keys, parent }))
    hfCut = null
    htmx.ajax('POST', paste.dataset.hfTreePaste, { source: paste, target: '#app', swap: 'innerHTML' })
  }
})
// ---------- tree table: Move Up / Move Down order a node among its siblings (Hierarchy.RecursiveHierarchyActions) ----------
/** The rows of the same parent as `row` (its level, between the rows of that parent's subtree), in order. */
function hfSiblings(row) {
  const level = Number(row.dataset.hfLevel)
  const list = [row]
  for (let p = row.previousElementSibling; p && Number(p.dataset.hfLevel) >= level; p = p.previousElementSibling) if (Number(p.dataset.hfLevel) === level && p.dataset.hfNode) list.unshift(p)
  for (let n = row.nextElementSibling; n && Number(n.dataset.hfLevel) >= level; n = n.nextElementSibling) if (Number(n.dataset.hfLevel) === level && n.dataset.hfNode) list.push(n)
  return list
}
/** The node id of the row's parent, empty for a top-level row. */
function hfParentOf(row) {
  const level = Number(row.dataset.hfLevel)
  for (let p = row.previousElementSibling; p; p = p.previousElementSibling) if (p.dataset.hfNode && Number(p.dataset.hfLevel) < level) return p.dataset.hfNode
  return ''
}
document.addEventListener('click', e => {
  const button = e.target.closest?.('[data-hf-tree-sibling]')
  if (!button || button.disabled) return
  const box = document.querySelector(button.dataset.hfNeedsSelection)?.querySelector('tbody .hf-checkbox:checked')
  const row = box?.closest('tr')
  if (!row) return
  const list = hfSiblings(row), at = list.indexOf(row)
  const next = button.dataset.hfTreeSibling === 'up' ? list[at - 1]?.dataset.hfNode : (list[at + 2]?.dataset.hfNode ?? '')
  if (next == null) return
  htmx.ajax('POST', button.dataset.hfSiblingUrl, { source: button, target: '#app', swap: 'innerHTML', values: { keys: box.value, parent: hfParentOf(row), next } })
})

// ---------- tree table: drag and drop moves a node ----------
// As in Fiori elements: a node is dragged onto another one to move it below that one, or onto the empty area of the table to make it a
// top-level node. A node cannot be dropped on itself or one of its own nodes. The move is the same `$move` request Paste sends.
let hfDrag = null // { keys, row }
const hfMoveUrl = row => row.closest('.hf-page--lr, .hf-section--table')?.querySelector('[data-hf-tree-paste]')?.dataset.hfTreePaste
function hfMarkDraggable() {
  for (const row of document.querySelectorAll('table[data-hf-tree] tbody tr[data-hf-node]')) {
    const on = !!hfMoveUrl(row) && !!row.querySelector('.hf-checkbox')
    if (row.draggable !== on) row.draggable = on
  }
}
function hfInside(cutRow, target) {
  const level = Number(cutRow.dataset.hfLevel)
  if (target === cutRow) return true
  for (let next = cutRow.nextElementSibling; next && Number(next.dataset.hfLevel) > level; next = next.nextElementSibling) if (next === target) return true
  return false
}
function hfClearDrop() { for (const el of document.querySelectorAll('.hf-drop-target, .hf-drop-before, .hf-drop-after')) el.classList.remove('hf-drop-target', 'hf-drop-before', 'hf-drop-after') }
document.addEventListener('dragstart', e => {
  const row = e.target.closest?.('tr[data-hf-node]')
  const keys = row?.querySelector('.hf-checkbox')?.value
  if (!row || !keys || !hfMoveUrl(row)) return
  hfDrag = { keys, row }
  e.dataTransfer.effectAllowed = 'move'
  e.dataTransfer.setData('text/plain', row.dataset.hfNode)
  row.classList.add('hf-row--cut')
})
document.addEventListener('dragover', e => {
  if (!hfDrag) return
  const scope = e.target.closest?.('.hf-page--lr, .hf-section--table')
  if (!scope || scope !== hfDrag.row.closest('.hf-page--lr, .hf-section--table')) return
  const row = e.target.closest('tr[data-hf-node]')
  hfClearDrop()
  if (row) {
    const zone = hfZone(e, row)
    if (!hfDropAllowed(row, zone)) return
    row.classList.add(zone === 'into' ? 'hf-drop-target' : zone === 'before' ? 'hf-drop-before' : 'hf-drop-after')
  } else scope.querySelector('table[data-hf-tree]')?.classList.add('hf-drop-target')
  e.preventDefault()
  e.dataTransfer.dropEffect = 'move'
})
/** Where on a row a node is dropped: the upper or lower quarter puts it before or after that row (when the hierarchy orders siblings and
 *  the position is allowed), anywhere else makes it a child of the row. */
function hfZone(e, row) {
  const scope = row.closest('.hf-page--lr, .hf-section--table')
  const sibling = scope?.querySelector('[data-hf-tree-sibling]')
  if (!sibling || (!hfParentOf(row) && sibling.dataset.hfSiblingRoots === 'false')) return 'into'
  const box = row.getBoundingClientRect()
  const y = (e.clientY - box.top) / box.height
  return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'into'
}
/** A node can go onto/between rows unless that would make it its own parent or put it below one of its own nodes. */
function hfDropAllowed(row, zone) {
  if (row === hfDrag.row) return false
  const newParent = zone === 'into' ? row : hfParentRow(row)
  return !(newParent && hfInside(hfDrag.row, newParent))
}
function hfParentRow(row) {
  const id = hfParentOf(row)
  return id ? [...row.closest('tbody').querySelectorAll('tr[data-hf-node]')].find(r => r.dataset.hfNode === id) : null
}
document.addEventListener('drop', e => {
  if (!hfDrag) return
  const scope = e.target.closest?.('.hf-page--lr, .hf-section--table')
  if (!scope || scope !== hfDrag.row.closest('.hf-page--lr, .hf-section--table')) return
  const row = e.target.closest('tr[data-hf-node]')
  const zone = row ? hfZone(e, row) : 'into'
  if (row && !hfDropAllowed(row, zone)) return
  e.preventDefault()
  const { keys, row: dragged } = hfDrag
  hfClearDrop()
  hfDrag = null
  const values = { keys, parent: row?.dataset.hfNode ?? '' }
  if (row && zone !== 'into') {
    // between two siblings: below the row's own parent, before the row (or before the one after it)
    values.parent = hfParentOf(row)
    const list = hfSiblings(row)
    values.next = zone === 'before' ? row.dataset.hfNode : (list[list.indexOf(row) + 1]?.dataset.hfNode ?? '')
  }
  htmx.ajax('POST', hfMoveUrl(dragged), { source: dragged, target: '#app', swap: 'innerHTML', values })
})
document.addEventListener('dragend', () => { hfClearDrop(); hfDrag?.row.classList.remove('hf-row--cut'); hfDrag = null; hfMarkCut() })
document.addEventListener('htmx:after:swap', hfMarkDraggable)
document.addEventListener('DOMContentLoaded', hfMarkDraggable)
// the cut node stays marked while the tree loads more rows; leaving the tree (another page in #app) ends the paste mode
document.addEventListener('htmx:after:swap', () => {
  if (hfCut && !document.querySelector('[data-hf-tree]')) hfCut = null
  hfMarkCut()
  hfSyncSelection()
})

// ---------- toast: shown for a few seconds, then removed ----------
let hfToastTimer
document.addEventListener('htmx:after:swap', () => {
  const toast = document.querySelector('#toast .fd-message-toast')
  if (!toast) return
  clearTimeout(hfToastTimer)
  hfToastTimer = setTimeout(() => toast.remove(), 3000)
})

// ---------- messages: field value states + the footer's "Message Details" (FE's message popover) ----------
// The list lives here. The server feeds it: persisted draft messages as data-hf-messages on #op-page when
// a page loads, and `HX-Trigger: {"hf:messages": {set, clear, reset}}` after edits and failed saves.
const hfMessages = { page: null, list: [] }

// the page being worked on: the only Object Page, or in a flexible column layout the one in the right-most column (its ids carry a prefix there)
const hfOpPage = () => [...document.querySelectorAll('[id$="op-page"]')].pop() ?? null

const hfFieldControl = wrapper => wrapper.querySelector('input:not([type=hidden]), textarea, select')

function hfRenderMessages() {
  const page = hfOpPage()
  if (!page) return
  const byPath = new Map()
  for (const m of hfMessages.list) if (m.path && (!byPath.has(m.path) || m.severity === 'error')) byPath.set(m.path, m)
  for (const wrapper of page.querySelectorAll('[data-hf-field]')) {
    const m = byPath.get(wrapper.dataset.hfField)
    const control = hfFieldControl(wrapper)
    wrapper.classList.toggle('hf-field--error', m?.severity === 'error')
    wrapper.classList.toggle('hf-field--warning', m?.severity === 'warning')
    control?.classList.toggle('is-error', m?.severity === 'error')
    control?.classList.toggle('is-warning', m?.severity === 'warning')
    if (control) m ? control.setAttribute('aria-invalid', m.severity === 'error') : control.removeAttribute('aria-invalid')
    const bubble = wrapper.querySelector('.hf-field__message')
    if (bubble) bubble.textContent = m?.text ?? ''
  }
  const holder = page.querySelector('.hf-footer__messages')
  if (!holder) return
  const list = [...hfMessages.list].sort((a, b) => (b.severity === 'error') - (a.severity === 'error'))
  if (!list.length) { holder.replaceChildren(); return }
  const errors = list.filter(m => m.severity === 'error').length
  const level = errors ? 'error' : list[0].severity === 'warning' ? 'warning' : 'info'
  const icon = { error: 'error', warning: 'alert', info: 'message-information', success: 'message-success' }
  const open = holder.querySelector('.hf-popover.is-open') != null
  holder.innerHTML = `
    <div class="hf-popover hf-popover--up${open ? ' is-open' : ''}">
      <button type="button" class="hf-msg-button hf-msg-button--${level}" data-hf-popover-toggle aria-haspopup="true" aria-expanded="${open}" aria-label="Messages">
        <i class="sap-icon--${icon[level]}" aria-hidden="true"></i><span class="hf-msg-button__count"></span>
      </button>
      <div class="fd-popover__body hf-msg-popover">
        <header class="hf-msg-popover__header"><strong data-hf-title></strong></header>
        <ul class="hf-msg-popover__list"></ul>
      </div>
    </div>`
  holder.querySelector('.hf-msg-button__count').textContent = String(list.length)
  holder.querySelector('[data-hf-title]').textContent = holder.dataset.title || 'Message Details'
  const ul = holder.querySelector('ul')
  for (const m of list) {
    const li = document.createElement('li')
    li.innerHTML = `<button type="button" class="hf-msg-item"><i class="sap-icon--${icon[m.severity] || 'message-information'} hf-msg-item__icon hf-msg-item__icon--${m.severity}" aria-hidden="true"></i><span><span class="hf-msg-item__text"></span><span class="hf-msg-item__label"></span></span></button>`
    li.querySelector('.hf-msg-item__text').textContent = m.text
    li.querySelector('.hf-msg-item__label').textContent = m.label || ''
    li.querySelector('button').addEventListener('click', () => {
      hfClosePopovers()
      const wrapper = m.path && hfOpPage()?.querySelector(`[data-hf-field="${CSS.escape(m.path)}"]`)
      const control = wrapper && hfFieldControl(wrapper)
      control?.scrollIntoView({ block: 'center' })
      control?.focus()
    })
    ul.appendChild(li)
  }
}

function hfLoadMessages() {
  const page = hfOpPage()
  if (page === hfMessages.page) return hfRenderMessages() // same page, e.g. a field morphed: keep the list
  hfMessages.page = page
  try { hfMessages.list = page?.dataset.hfMessages ? JSON.parse(page.dataset.hfMessages) : [] } catch { hfMessages.list = [] }
  hfRenderMessages()
}

// the browser tab follows the object's title while it is edited
// (a page started by a shell leaves the tab to it)
document.addEventListener('hf:title', e => { const title = e.detail?.value ?? e.detail; if (typeof title === 'string' && title && !document.querySelector('[data-hf-shell]')) document.title = title })

document.addEventListener('hf:messages', e => {
  const { set = [], clear = [], reset = false } = e.detail?.value ?? e.detail ?? {}
  if (reset) hfMessages.list = []
  const gone = new Set([...clear, ...set.map(m => m.path)].filter(Boolean))
  hfMessages.list = hfMessages.list.filter(m => !gone.has(m.path)).concat(set)
  hfRenderMessages()
  if (hfSaveAt && Date.now() - hfSaveAt < 20000 && set.some(m => m.severity === 'error')) {
    hfSaveAt = 0 // FE opens the message popover after a Save that failed; the swap of the response closes popovers, so it is opened when that is done
    hfOpenMessages = true
    setTimeout(hfOpenMessagePopover, 500)
  }
})
document.addEventListener('htmx:after:swap', hfLoadMessages)
document.addEventListener('DOMContentLoaded', hfLoadMessages)
document.addEventListener('hf:ready', hfLoadMessages)

// ---------- time zone: the server renders dates and times in the zone of this browser ----------
// (a header on every htmx request; the cookie is for a full page load, which cannot carry one)
const hfTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
if (hfTimeZone) {
  document.cookie = `hf-tz=${encodeURIComponent(hfTimeZone)}; path=/; SameSite=Lax`
  document.addEventListener('htmx:config:request', e => { e.detail.ctx.request.headers['X-Hf-Timezone'] = hfTimeZone })
}

// ---------- row click: ignore clicks on the row's own controls ----------
// A bracketed `hx-trigger="click[...]"` filter makes htmx compile the expression with `new Function`, which a CSP
// without 'unsafe-eval' (e.g. SAP Work Zone) blocks -- so the filter lives here, as plain code.
document.addEventListener('htmx:config:request', e => {
  const { sourceElement, sourceEvent } = e.detail.ctx
  if (sourceElement.matches?.('tr.fd-table__row--activable') && sourceEvent?.type === 'click'
    && sourceEvent.target.closest?.('.fd-table__cell--checkbox, .hf-col-fill, input, select, textarea, button, a')) e.preventDefault()
})

// ---------- growing: the List Report loads the rows after the ones shown when its "More" button scrolls into view ----------
// Table sections of an Object Page keep the button alone (FE: they grow on demand). The button stays (it is what loads the rows without scripts, and says how many are there); scrolling to it presses it.
// Every `$table` response replaces the button, so each new one is observed; one that is still in view after its rows
// arrived (a tall window, a short page) loads the next batch too.
const hfGrowObserver = 'IntersectionObserver' in window && new IntersectionObserver(entries => {
  for (const { isIntersecting, target } of entries) {
    if (isIntersecting && target.isConnected && !target.disabled && !target.classList.contains('htmx-request')) target.click()
  }
}, { rootMargin: '0px 0px 80px 0px' })
function hfObserveGrowing() {
  if (hfGrowObserver) document.querySelectorAll('#lr-growing .hf-table__growing-button').forEach(button => hfGrowObserver.observe(button))
}
document.addEventListener('htmx:after:swap', hfObserveGrowing)
document.addEventListener('DOMContentLoaded', hfObserveGrowing)
document.addEventListener('hf:ready', hfObserveGrowing)

// ---------- flexible column layout (render/fcl.js) ----------
// The server swaps one column at a time and says in #fcl-marker which layout that column asks for. The layout is applied
// when the right-most column changes (a page opens or a column closes); edits inside a column leave the user's choice
// (full screen) alone.
const HF_FCL_FULLSCREEN = ['MidColumnFullScreen', 'EndColumnFullScreen']

function hfFclSync() {
  const fcl = document.getElementById('fcl')
  if (!fcl) return
  const present = [...fcl.querySelectorAll(':scope > .hf-fcl__col')].filter(col => !col.hidden && (col.hasChildNodes() || col.hasAttribute('hx-get')))
  const deepest = String(Math.max(0, ...present.map(col => Number(col.dataset.hfCol))))
  const marker = document.getElementById('fcl-marker')
  if (deepest !== fcl.dataset.hfDeepest) {
    const opened = Number(deepest) > Number(fcl.dataset.hfDeepest)
    const column = fcl.querySelector(`:scope > [data-hf-col="${deepest}"]`)
    // a column that opens grows from nothing: it is a new element, so it starts at zero width for one frame (not without motion)
    const still = document.body.classList.contains('hf-no-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches
    if (opened && column && !still) { column.style.setProperty('--hf-w', '0%'); void column.offsetWidth; requestAnimationFrame(() => column.style.removeProperty('--hf-w')) }
    fcl.dataset.hfDeepest = deepest
    hfFclResetSize(fcl)
    if (marker?.dataset.hfLayout) fcl.dataset.hfLayout = marker.dataset.hfLayout
  }
  hfFclSeparators(fcl)
  const full = HF_FCL_FULLSCREEN.includes(fcl.dataset.hfLayout)
  for (const button of fcl.querySelectorAll('[data-hf-fcl-fullscreen]')) {
    const label = full ? button.dataset.hfExit : button.dataset.hfEnter
    button.setAttribute('aria-pressed', String(full))
    button.setAttribute('aria-label', label)
    button.title = label
    button.querySelector('i').className = full ? 'sap-icon--exit-full-screen' : 'sap-icon--full-screen'
  }
  // the List Report row of the object that is open
  const path = decodeURIComponent(location.pathname).replace(/,IsActiveEntity=(?:true|false)/g, '')
  for (const row of fcl.querySelectorAll('.hf-fcl__col[data-hf-col="0"] tr[hx-get]')) {
    const href = decodeURIComponent(row.getAttribute('hx-get')).replace(/,IsActiveEntity=(?:true|false)/g, '')
    row.classList.toggle('is-selected', deepest !== '0' && (path === href || path.endsWith(href) || path.includes(`${href}/`)))
  }
}
// the layout type decides the widths again (after a layout change, full screen or an arrow)
function hfFclResetSize(fcl) {
  fcl.removeAttribute('data-hf-custom')
  for (const n of [0, 1, 2]) fcl.style.removeProperty(`--hf-c${n}`)
}

// the arrow on a separator: the two layouts of a pair swap which column is wide
const HF_FCL_ARROWS = {
  TwoColumnsMidExpanded: { column: '1', icon: 'right', to: 'TwoColumnsBeginExpanded' },
  TwoColumnsBeginExpanded: { column: '1', icon: 'left', to: 'TwoColumnsMidExpanded' },
  ThreeColumnsEndExpanded: { column: '2', icon: 'right', to: 'ThreeColumnsMidExpanded' },
  ThreeColumnsMidExpanded: { column: '2', icon: 'left', to: 'ThreeColumnsEndExpanded' }
}

function hfFclSeparators(fcl) {
  let label = ''
  try { label = JSON.parse(document.getElementById('hf-texts')?.textContent || '{}').ResizeColumns || '' } catch { /* no texts */ }
  const arrow = HF_FCL_ARROWS[fcl.dataset.hfLayout]
  for (const sep of fcl.querySelectorAll('[data-hf-sep]')) {
    if (label) sep.setAttribute('aria-label', label)
    const button = sep.querySelector('[data-hf-fcl-arrow]')
    const mine = arrow && sep.closest('.hf-fcl__col')?.dataset.hfCol === arrow.column
    button.hidden = !mine
    if (mine) { button.querySelector('i').className = `sap-icon--slim-arrow-${arrow.icon}`; if (label) button.title = label }
  }
}

document.addEventListener('htmx:after:swap', hfFclSync)
document.addEventListener('DOMContentLoaded', hfFclSync)
document.addEventListener('hf:ready', hfFclSync)

// a request made while the layout is on screen is answered with the column to swap, not the whole layout
document.addEventListener('htmx:config:request', e => {
  const { request } = e.detail.ctx
  if (document.getElementById('fcl') && !request.headers['X-Hf-Fcl']) request.headers['X-Hf-Fcl'] = '1'
  // Edit, Save and Discard of the first page leave the page in the third column open (it follows, see hfFclFollowRoot)
  if (String(request.method).toUpperCase() === 'POST' && /\/\$(edit|save|discard)$/.test(request.action) && hfFclColumn(2)) request.headers['X-Hf-Fcl-Keep'] = '1'
})

const hfFclColumn = n => {
  const col = document.getElementById(`fcl-col-${n}`)
  return col && !col.hidden && col.hasChildNodes() ? col : null
}

// Drafts: one root (the first page, like in Fiori elements / CAP): Edit makes the whole object editable, the pages of the columns
// to its right (their Edit, on a sub-object page, edits this root) show its draft; Save and Discard bring them back to the saved version.
// The third column asks for the version that matches the first page's mode, whatever happened (a refused Save changes nothing).
let hfFclFollowing = false
function hfFclFollowRoot() {
  const third = hfFclColumn(2)
  const root = hfFclColumn(1)
  const url = third?.dataset.hfUrl
  if (hfFclFollowing || !root || !url || !/IsActiveEntity=(true|false)/.test(url)) return
  const draft = !!root.querySelector('.hf-page--edit')
  const wanted = url.replace(/IsActiveEntity=(?:true|false)/g, `IsActiveEntity=${!draft}`)
  if (wanted === url) return
  hfFclFollowing = true
  htmx.ajax('GET', wanted, { target: '#app', swap: 'innerHTML', replace: wanted, headers: { 'X-Hf-Fcl': 'keep' } }).finally(() => { hfFclFollowing = false })
}
document.addEventListener('htmx:after:swap', () => setTimeout(hfFclFollowRoot, 0))

// A draft action (New, Edit, Save, Discard) changes what the List Report holds: its own drafts are rows beside the saved ones. The
// List Report in the first column stays on screen while the page beside it does the action, so it asks for its rows again (with the
// filters, search and sort it shows, quietly: the URL is the open page's) once the response is swapped in. Without columns the list
// is fetched afresh when the user comes back to it.
let hfListDirty = false
document.addEventListener('hf:listChanged', () => { hfListDirty = true })
function hfRefreshList() {
  if (!hfListDirty) return
  hfListDirty = false
  const body = document.querySelector('#fcl [id$="lr-table-body"]')
  const form = body?.closest('.hf-page')?.querySelector('form[id$="lr-filter-bar"]')
  if (!body || !form) return
  const params = new URLSearchParams(new FormData(form))
  for (const [key, value] of [...params]) if (value === '') params.delete(key)
  htmx.ajax('GET', `${form.getAttribute('hx-get')}${params.size ? '?' + params : ''}`, { target: body, swap: 'innerHTML', headers: { 'X-Hf-Quiet': '1' } })
}
document.addEventListener('htmx:after:swap', () => setTimeout(hfRefreshList, 0))

// resizing: dragging a separator (or the arrow keys on it) moves the border between two columns; neither gets narrower than 15%
const HF_FCL_MIN = 0.15
function hfFclResize(fcl, n, start, dx) {
  const left = Math.min(Math.max(start.widths[n - 1] + dx, HF_FCL_MIN * start.total), start.widths[n - 1] + start.widths[n] - HF_FCL_MIN * start.total)
  const widths = start.widths.map((w, i) => i === n - 1 ? left : i === n ? start.widths[n - 1] + start.widths[n] - left : w)
  widths.forEach((w, i) => fcl.style.setProperty(`--hf-c${i}`, `${(w / start.total * 100).toFixed(2)}%`))
  fcl.setAttribute('data-hf-custom', '')
}

function hfFclSizes(fcl) {
  return { widths: [...fcl.querySelectorAll(':scope > .hf-fcl__col')].map(col => col.getBoundingClientRect().width), total: fcl.getBoundingClientRect().width }
}

let hfFclDrag = null
document.addEventListener('pointerdown', e => {
  const sep = e.target.closest?.('[data-hf-sep]')
  if (!sep || e.button > 0 || e.target.closest('[data-hf-fcl-arrow]')) return
  const fcl = document.getElementById('fcl')
  hfFclDrag = { fcl, sep, n: Number(sep.closest('.hf-fcl__col').dataset.hfCol), x: e.clientX, ...hfFclSizes(fcl) }
  fcl.classList.add('hf-fcl--dragging')
  sep.classList.add('is-active')
  sep.setPointerCapture?.(e.pointerId)
  e.preventDefault()
})
document.addEventListener('pointermove', e => {
  if (hfFclDrag) hfFclResize(hfFclDrag.fcl, hfFclDrag.n, hfFclDrag, (e.clientX - hfFclDrag.x) * (getComputedStyle(hfFclDrag.fcl).direction === 'rtl' ? -1 : 1))
})
const hfFclDragEnd = () => {
  if (!hfFclDrag) return
  hfFclDrag.fcl.classList.remove('hf-fcl--dragging')
  hfFclDrag.sep.classList.remove('is-active')
  hfFclDrag = null
}
document.addEventListener('pointerup', hfFclDragEnd)
document.addEventListener('pointercancel', hfFclDragEnd)
document.addEventListener('keydown', e => {
  const sep = e.target.closest?.('[data-hf-sep]')
  if (!sep || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
  const fcl = document.getElementById('fcl')
  const start = hfFclSizes(fcl)
  hfFclResize(fcl, Number(sep.closest('.hf-fcl__col').dataset.hfCol), start, (e.key === 'ArrowRight' ? 1 : -1) * start.total * 0.02)
  e.preventDefault()
})

document.addEventListener('click', e => {
  if (e.target.closest?.('[data-hf-fcl-arrow]')) {
    const layoutHolder = document.getElementById('fcl')
    const to = layoutHolder && HF_FCL_ARROWS[layoutHolder.dataset.hfLayout]?.to
    if (to) { hfFclResetSize(layoutHolder); layoutHolder.dataset.hfLayout = to; hfFclSync() }
    return
  }
  const button = e.target.closest?.('[data-hf-fcl-fullscreen]')
  const fcl = button && document.getElementById('fcl')
  if (!fcl) return
  const column = button.closest('.hf-fcl__col')?.dataset.hfCol
  const target = column === '2' ? 'EndColumnFullScreen' : 'MidColumnFullScreen'
  hfFclResetSize(fcl)
  if (fcl.dataset.hfLayout === target) fcl.dataset.hfLayout = fcl.dataset.hfRestore || document.getElementById('fcl-marker')?.dataset.hfLayout || 'TwoColumnsMidExpanded'
  else { fcl.dataset.hfRestore = fcl.dataset.hfLayout; fcl.dataset.hfLayout = target }
  hfFclSync()
})

// ---------- draft status in the footer ("Saving..." while a field PATCH is on its way) ----------
document.addEventListener('htmx:before:request', e => {
  const status = hfOpPage()?.querySelector('.hf-draft-status')
  if (status && e.target?.hasAttribute?.('hx-patch')) status.textContent = status.dataset.saving || ''
})

// ---------- modal dialogs (value help): Cancel / Escape close, a row writes its value into the field ----------
function hfCloseDialog() {
  document.querySelectorAll('.hf-overlay[data-hf-dialog]').forEach(hfDismiss)
}

document.addEventListener('click', e => {
  if (e.target.closest('[data-hf-dialog-close]')) return hfCloseDialog()
  const row = e.target.closest('.hf-vh-row')
  if (row) hfPickValue(row)
})
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && document.querySelector('.hf-overlay[data-hf-dialog]')) { e.preventDefault(); hfCloseDialog() }
  if (e.key === 'Enter' && e.target.classList?.contains('hf-vh-row')) hfPickValue(e.target)
  // F4 opens the value help of the focused field, like in Fiori elements
  if (e.key === 'F4') e.target.closest?.('.hf-input-group')?.querySelector('.hf-vh-open')?.click()
})

/** Writes the chosen key into the field the dialog was opened for and fires `change`: a draft PATCHes
 *  it right away, a direct-edit form just keeps it until Save. */
function hfPickValue(row) {
  const path = row.closest('[data-hf-path]')?.dataset.hfPath
  const input = path && document.querySelector(`[data-hf-field="${CSS.escape(path)}"] input[name="${CSS.escape(path)}"]`)
  hfCloseDialog()
  if (!input) return
  hfSetFieldValue(input, row.dataset.value)
  input.focus()
}

/** Sets an input from a pick (dialog row, suggestion) and commits it once. The browser would fire its own
 *  `change` again when the field is left (the value differs from the one at focus), which would send the same
 *  PATCH a second time, so that echo is swallowed. */
function hfSetFieldValue(input, value) {
  input.value = value
  input._hfCommitted = value
  input.dispatchEvent(new Event('change', { bubbles: true }))
}
document.addEventListener('change', e => {
  const input = e.target
  if (e.isTrusted && input._hfCommitted !== undefined && input.value === input._hfCommitted) { e.stopImmediatePropagation(); input._hfCommitted = undefined }
}, true)

// ---------- value help field: type-ahead under the input ----------
const hfSuggestBox = input => input.closest('.hf-vh-field')?.querySelector('.hf-suggest')
function hfCloseSuggest(box) {
  if (!box) return
  box.hidden = true
  box.closest('.hf-vh-field')?.querySelector('[data-hf-vh-input]')?.setAttribute('aria-expanded', 'false')
}
let hfSuggestTimer
document.addEventListener('input', e => {
  const input = e.target.closest?.('[data-hf-vh-input]')
  if (!input) return
  clearTimeout(hfSuggestTimer)
  const box = hfSuggestBox(input)
  const text = input.value.trim()
  if (!text) return hfCloseSuggest(box)
  hfSuggestTimer = setTimeout(() => {
    const url = input.closest('.hf-vh-field').querySelector('.hf-vh-open').dataset.hfSuggestUrl
    htmx.ajax('GET', `${url}?mode=suggest&$search=${encodeURIComponent(text)}`, { target: box, swap: 'innerHTML', source: input })
  }, 250)
})
document.addEventListener('htmx:after:swap', e => {
  const box = e.target?.closest?.('.hf-suggest') || (e.detail?.ctx?.target?.classList?.contains('hf-suggest') ? e.detail.ctx.target : null)
  if (!box) return
  box.hidden = false
  box.closest('.hf-vh-field')?.querySelector('[data-hf-vh-input]')?.setAttribute('aria-expanded', 'true')
})
// clicking in the popup must not take the focus away from the input (that would close it before the click lands)
document.addEventListener('mousedown', e => { if (e.target.closest('.hf-suggest')) e.preventDefault() })
document.addEventListener('click', e => {
  const row = e.target.closest('.hf-suggest-row')
  if (row) {
    const input = row.closest('.hf-vh-field').querySelector('[data-hf-vh-input]')
    hfCloseSuggest(row.closest('.hf-suggest'))
    hfSetFieldValue(input, row.dataset.value)
    return
  }
  const all = e.target.closest('[data-hf-show-all]')
  if (all) {
    const field = all.closest('.hf-vh-field')
    const input = field.querySelector('[data-hf-vh-input]')
    hfCloseSuggest(all.closest('.hf-suggest'))
    htmx.ajax('GET', `${field.querySelector('.hf-vh-open').dataset.hfSuggestUrl}?$search=${encodeURIComponent(input.value.trim())}`, { target: '#dialogs', swap: 'innerHTML', source: input })
  }
})
document.addEventListener('focusout', e => {
  const input = e.target.closest?.('[data-hf-vh-input]')
  if (input) hfCloseSuggest(hfSuggestBox(input))
})
document.addEventListener('keydown', e => {
  const input = e.target.closest?.('[data-hf-vh-input]')
  const box = input && hfSuggestBox(input)
  if (!box || box.hidden) return
  const rows = [...box.querySelectorAll('.hf-suggest-row')]
  const current = rows.findIndex(r => r.classList.contains('is-active'))
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    const next = e.key === 'ArrowDown' ? Math.min(current + 1, rows.length - 1) : Math.max(current - 1, 0)
    rows.forEach((r, i) => r.classList.toggle('is-active', i === next))
  } else if (e.key === 'Enter' && current >= 0) {
    e.preventDefault()
    hfCloseSuggest(box)
    hfSetFieldValue(input, rows[current].dataset.value)
  } else if (e.key === 'Escape') {
    e.stopPropagation()
    hfCloseSuggest(box)
  }
}, true)

// "Show Filters" in the value help reveals one filter input per column
document.addEventListener('click', e => {
  const toggle = e.target.closest('[data-hf-vh-filters]')
  if (!toggle) return
  const filters = toggle.closest('form').querySelector('.hf-vh__filters')
  filters.hidden = !filters.hidden
  toggle.textContent = filters.hidden ? toggle.dataset.show : toggle.dataset.hide
  toggle.setAttribute('aria-expanded', String(!filters.hidden))
})

// a suggestion popup that would run off the right edge opens towards the left instead
document.addEventListener('htmx:after:swap', () => {
  for (const box of document.querySelectorAll('.hf-suggest:not([hidden])')) {
    box.style.left = ''; box.style.right = ''
    if (box.getBoundingClientRect().right > window.innerWidth - 8) { box.style.left = 'auto'; box.style.right = '0' }
  }
})

// a freshly opened dialog puts the cursor in its search field
document.addEventListener('htmx:after:swap', () => document.querySelector('.hf-overlay[data-hf-dialog] [data-hf-autofocus]')?.focus())

// ---------- edits are sent in order ----------
// A field is PATCHed when the user leaves it, which is also when they click Save or Discard. Without care the
// Save can overtake a slow PATCH and activate the draft without that edit (Fiori elements queues these too).
// PATCHes therefore run one after another, and every other write (and every page navigation) waits for the
// PATCHes that are still on their way.
let hfLastPatch = Promise.resolve()
document.addEventListener('htmx:config:request', e => {
  const ctx = e.detail?.ctx
  const request = ctx?.request
  if (!request) return
  const method = String(request.method || 'GET').toUpperCase()
  const navigates = ctx.target?.id === 'app'
  if (method !== 'PATCH' && method === 'GET' && !navigates) return
  const send = ctx.fetch ?? window.fetch.bind(window)
  ctx.fetch = (url, init) => {
    if (method === 'PATCH') {
      const done = hfLastPatch.then(() => send(url, init), () => send(url, init))
      hfLastPatch = done.then(() => {}, () => {})
      return done
    }
    return hfLastPatch.then(() => send(url, init))
  }
})

// ---------- date-time filters ----------
// A `datetime-local` input shows (and takes) the browser's local time; the server only knows instants. The server renders the value
// of a reloaded URL into `data-hf-utc` (UTC) and the filter request carries the UTC instant of what the user picked.
const hfLocalTime = iso => {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const two = n => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}${date.getSeconds() ? `:${two(date.getSeconds())}` : ''}`
}
function hfInitDateTimes() {
  for (const input of document.querySelectorAll('input[type=datetime-local][data-hf-utc]')) {
    if (input.dataset.hfUtc && !input.value) input.value = hfLocalTime(input.dataset.hfUtc)
  }
}
document.addEventListener('DOMContentLoaded', hfInitDateTimes)
document.addEventListener('hf:ready', hfInitDateTimes)
document.addEventListener('htmx:after:swap', hfInitDateTimes)
document.addEventListener('htmx:config:request', e => {
  const body = e.detail?.ctx?.request?.body
  if (!body?.has) return
  for (const input of document.querySelectorAll('form.hf-filter-bar input[type=datetime-local]')) {
    if (!body.has(input.name)) continue
    const date = new Date(input.value)
    body.set(input.name, input.value && !Number.isNaN(date.getTime()) ? date.toISOString() : '')
  }
})

// ---------- side effects wait for the field group to be left ----------
// Like Fiori elements, a change only has its side effects (Common.SideEffects, pushed over the event stream) when the focus leaves
// the field group (the form section) the field is in, not on every change: the PATCH says so (`X-Hf-Defer`) and this page flushes
// (`POST <object>/$effects`) once the group is left and the PATCH is done. The flush is queued behind the PATCHes (above).
let hfEffects = null // { group, url }
document.addEventListener('htmx:config:request', e => {
  const ctx = e.detail?.ctx
  if (String(ctx?.request?.method).toUpperCase() !== 'PATCH') return
  const group = ctx.sourceElement?.closest?.('[data-hf-fieldgroup]')
  const action = ctx.request.action
  if (!group || !/\/\$field\/[^/]+$/.test(action)) return
  ctx.request.headers['X-Hf-Defer'] = '1'
  hfEffects = { group, url: action.replace(/\/\$field\/[^/]+$/, '/$effects') }
})
function hfFlushEffects() {
  const pending = hfEffects
  if (!pending || pending.group.contains(document.activeElement)) return
  hfEffects = null
  htmx.ajax('POST', pending.url, { source: pending.group, target: pending.group, swap: 'none' })
}
document.addEventListener('focusout', () => setTimeout(hfFlushEffects, 0))
document.addEventListener('htmx:after:request', e => { if (String(e.detail?.ctx?.request?.method).toUpperCase() === 'PATCH') setTimeout(hfFlushEffects, 0) })

// ---------- busy state and failed requests ----------
// Like Fiori elements: a request that takes longer than a second (UI5's busy indicator delay) puts a busy overlay on what is
// being replaced -- the List Report's table card, or the whole page for a navigation. The delay is a CSS animation, so a quick
// response never shows anything. The overlay also keeps a second click from queuing another request.
// An action button (Edit, Save, Discard Draft, Delete, a bound action: a POST or DELETE sent by a button) goes busy at once and
// is disabled until the response is in, so a second click cannot send it again; when its answer is partials, or does not swap
// the page, the column or page it sits in is the busy host.
const hfBusyCounts = new WeakMap()
const hfIsAction = ctx => /^(POST|DELETE)$/i.test(String(ctx?.request?.method)) && ctx?.sourceElement?.matches?.('button')
const hfIsPress = ctx => !!ctx?.sourceElement?.matches?.('button') // any request a button press sends
function hfBusyHost(ctx) {
  const target = ctx?.target
  if (!target || !target.closest) return null
  if (target.id === 'app') return target
  return target.closest('.hf-table-card') || (hfIsAction(ctx) ? ctx.sourceElement.closest('.hf-fcl__col, #app') : null)
}
function hfBusyButton(ctx, on) {
  if (!hfIsAction(ctx)) return
  const button = ctx.sourceElement
  button.classList.toggle('hf-busy-button', on)
  button.disabled = on
  if (on) button.setAttribute('aria-busy', 'true')
  else button.removeAttribute('aria-busy')
}
document.addEventListener('htmx:before:request', e => {
  hfBusyButton(e.detail?.ctx, true)
  const host = hfBusyHost(e.detail?.ctx)
  if (!host) return
  hfBusyCounts.set(host, (hfBusyCounts.get(host) || 0) + 1)
  host.classList.add('hf-busy')
  if (hfIsPress(e.detail?.ctx)) host.classList.add('hf-busy--now') // a button press shows its busy state at once, so it is not pressed again
  host.setAttribute('aria-busy', 'true')
})
document.addEventListener('htmx:finally:request', e => {
  hfBusyButton(e.detail?.ctx, false)
  const host = hfBusyHost(e.detail?.ctx)
  if (!host || !hfBusyCounts.has(host)) return
  const left = hfBusyCounts.get(host) - 1
  if (left > 0) return hfBusyCounts.set(host, left)
  hfBusyCounts.delete(host)
  host.classList.remove('hf-busy', 'hf-busy--now')
  host.removeAttribute('aria-busy')
})

// A request that cannot be answered (network down, timeout) or that the server fails (5xx) says so in a message strip; the
// page stays as it was (a 5xx body is not swapped in).
function hfRequestFailed() {
  hfShowError('RequestFailed', 'The request could not be completed. Please try again.')
}
function hfShowError(key, fallback) {
  let text = fallback
  try { text = JSON.parse(document.getElementById('hf-texts')?.textContent || '{}')[key] || text } catch { /* keep the default */ }
  const holder = document.getElementById('messages')
  if (!holder) return
  holder.replaceChildren()
  const strip = document.createElement('div')
  strip.className = 'fd-message-strip fd-message-strip--error'
  strip.setAttribute('role', 'alert')
  strip.innerHTML = '<div class="fd-message-strip__content"><div class="fd-message-strip__text"></div></div><button type="button" class="fd-message-strip__close" aria-label="Close"></button>'
  strip.querySelector('.fd-message-strip__text').textContent = text
  strip.querySelector('button').addEventListener('click', () => strip.remove())
  holder.append(strip)
}
document.addEventListener('htmx:error', hfRequestFailed)

// ---------- intent-based navigation ----------
// The link of a UI.DataFieldForIntentBasedNavigation asks the shell's adapter to navigate. Only the launchpad adapter can; a page
// without one (standalone, or rendered by the plugin itself) reports that it needs a launchpad.
document.addEventListener('click', async e => {
  const link = e.target.closest?.('[data-hf-intent-object]')
  if (!link) return
  e.preventDefault()
  e.stopPropagation() // a link in a table row does not open the row
  const unavailable = () => hfShowError('NavigationUnavailable', 'Navigation to another app is only possible in an SAP Fiori launchpad.')
  const adapter = window.HtmxShell?.adapter
  if (!adapter?.navigate) return unavailable()
  try {
    // the target gets the page's context as parameters, as in Fiori elements; without them it opens on its own start page
    const params = await hfIntentParameters(link)
    await adapter.navigate({ semanticObject: link.dataset.hfIntentObject, action: link.dataset.hfIntentAction, params })
  } catch { unavailable() }
}, true) // capture: before the row's own click (it would open the row)

// A property with Common.SemanticObject: its value is a link that opens a popover of the targets the launchpad has for that object. A
// page without a launchpad (no `getLinks`) has no targets: the popover says so.
document.addEventListener('click', async e => {
  const link = e.target.closest?.('[data-hf-semantic-object]')
  if (!link) return
  e.preventDefault()
  e.stopPropagation() // in a table row the click does not open the row
  hfClosePopovers()
  for (const old of document.querySelectorAll('.hf-semantic-popover')) old.remove()
  const adapter = window.HtmxShell?.adapter
  const params = { [link.dataset.hfSemanticParam]: link.dataset.hfSemanticValue }
  // the popover is there at once (the launchpad's first answer can take a moment), and filled when the targets arrive
  const box = document.createElement('div')
  box.className = 'hf-semantic-popover'
  box.setAttribute('role', 'menu')
  box.setAttribute('aria-busy', 'true')
  const note = text => { const p = document.createElement('p'); p.className = 'hf-semantic-popover__none'; p.textContent = text; return p }
  box.append(note(link.dataset.hfLoading || 'Loading…'))
  document.body.append(box)
  const place = () => {
    const at = link.getBoundingClientRect()
    box.style.left = `${Math.max(8, Math.min(at.left, innerWidth - box.offsetWidth - 8))}px`
    box.style.top = `${at.bottom + 4}px`
  }
  place()
  const close = ev => { if (!box.contains(ev.target)) { box.remove(); document.removeEventListener('click', close, true); document.removeEventListener('keydown', esc, true) } }
  const esc = ev => { if (ev.key === 'Escape') { box.remove(); document.removeEventListener('click', close, true); document.removeEventListener('keydown', esc, true) } }
  setTimeout(() => { document.addEventListener('click', close, true); document.addEventListener('keydown', esc, true) })
  let links = []
  try { links = adapter?.getLinks ? await adapter.getLinks({ semanticObject: link.dataset.hfSemanticObject, params }) : [] } catch { links = [] }
  // Common.SemanticObjectUnavailableActions: the actions of the object that are not offered (a link is `#Object-action?…` or `#Object-action~context`)
  const unavailable = new Set((link.dataset.hfSemanticUnavailable || '').split(' ').filter(Boolean))
  if (unavailable.size) links = links.filter(target => !unavailable.has((String(target.intent).match(/^#[^-?~&]*-([^?~&]*)/) || [])[1]))
  if (!box.isConnected) return // closed meanwhile
  // one target left (the open app was dropped): the link goes there at once, as in Fiori elements
  if (links.length === 1) { box.remove(); document.removeEventListener('click', close, true); document.removeEventListener('keydown', esc, true); adapter.navigateTo(links[0].intent).catch(() => hfShowError('NavigationUnavailable', 'Navigation to another app is only possible in an SAP Fiori launchpad.')); return }
  box.removeAttribute('aria-busy')
  box.replaceChildren()
  if (links.length) {
    for (const target of links) {
      const item = document.createElement('button')
      item.type = 'button'; item.className = 'hf-popover__item'; item.setAttribute('role', 'menuitem'); item.textContent = target.text
      item.addEventListener('click', () => { box.remove(); adapter.navigateTo(target.intent).catch(() => hfShowError('NavigationUnavailable', 'Navigation to another app is only possible in an SAP Fiori launchpad.')) })
      box.append(item)
    }
  } else box.append(note(link.dataset.hfNoLinks || 'No navigation targets are available.'))
  place()
}, true)

document.addEventListener('htmx:after:swap', () => { for (const box of document.querySelectorAll('.hf-semantic-popover')) box.remove() })

// Fiori elements shows an intent only when the launchpad has a target for it (`isNavigationSupported`): the button is hidden, the link is
// plain text. Without a launchpad adapter nothing is known and the click reports it (above).
const hfIntentSupport = new Map() // 'Object-action' -> boolean
async function hfCheckIntents() {
  const adapter = window.HtmxShell?.adapter
  if (!adapter?.isSupported) return
  const elements = [...document.querySelectorAll('[data-hf-intent-object]:not([data-hf-intent-checked])')]
  for (const element of elements) element.dataset.hfIntentChecked = '1'
  const keyOf = element => `${element.dataset.hfIntentObject}-${element.dataset.hfIntentAction}`
  const unknown = [...new Set(elements.map(keyOf))].filter(key => !hfIntentSupport.has(key))
  if (unknown.length) {
    try {
      const answer = await adapter.isSupported(unknown.map(key => ({ semanticObject: key.slice(0, key.indexOf('-')), action: key.slice(key.indexOf('-') + 1) })))
      unknown.forEach((key, i) => hfIntentSupport.set(key, answer[i] !== false))
    } catch { return }
  }
  for (const element of elements) {
    if (hfIntentSupport.get(keyOf(element)) !== false || !element.isConnected) continue
    if (element.tagName === 'A') { const text = document.createElement('span'); text.textContent = element.textContent; element.replaceWith(text) } else element.hidden = true
  }
}
document.addEventListener('htmx:after:swap', () => { hfCheckIntents() })
document.addEventListener('hf:ready', () => { hfCheckIntents() }) // the first page is in before the shell has set its adapter
document.addEventListener('DOMContentLoaded', () => { hfCheckIntents() })

/** The parameters the server works out for an intent button (`$intent`), asked with the headers the page's own requests carry (the
 *  app and its base path, the client id), which sit in `hx-headers:inherited` attributes up the tree. `{}` when it cannot be asked: the
 *  navigation still happens, only without a context. */
async function hfIntentParameters(link) {
  let url = link.dataset.hfIntentContext
  if (!url) return {}
  // a toolbar button of a table: the context is the selected row (none selected: no context)
  if (link.dataset.hfIntentSelection) {
    const ticked = document.querySelectorAll(`${link.dataset.hfIntentSelection} .hf-checkbox:checked`)
    if (ticked.length !== 1) return {}
    url += `&path=${encodeURIComponent(`${link.dataset.hfIntentSet}(${ticked[0].value})`)}`
  }
  const headers = {}
  for (let el = link; el; el = el.parentElement) {
    const inherited = el.getAttribute('hx-headers:inherited')
    if (!inherited) continue
    try { for (const [name, value] of Object.entries(JSON.parse(inherited))) if (!(name in headers)) headers[name] = value } catch { /* not JSON: not ours */ }
  }
  try {
    const res = await fetch(url, { headers, credentials: 'same-origin' })
    return res.ok ? (await res.json()).params ?? {} : {}
  } catch { return {} }
}
document.addEventListener('htmx:after:request', e => {
  if ((e.detail?.ctx?.response?.status ?? 0) < 500) return
  e.preventDefault()
  hfRequestFailed()
})

// ---------- a field the server redraws shows the server's value ----------
// A morph updates the `value` attribute of an input, but an input somebody typed in keeps showing what was typed. When the value
// of a field changes elsewhere (the currency in the Price field and the Currency field are one property) the redrawn field has to
// show it, so what is not being typed in right now goes back to the attribute. "Being typed in" is text entered since the last change,
// not just having the focus: a Tab into the redrawn field is no reason to keep its old value.
document.addEventListener('input', e => { if (e.target?.dataset) e.target.dataset.hfTyping = '1' }, true)
document.addEventListener('change', e => { if (e.target?.dataset) delete e.target.dataset.hfTyping }, true)
document.addEventListener('htmx:after:settle', e => {
  const field = e.target
  if (!field?.matches?.('[data-hf-field]')) return
  for (const control of field.querySelectorAll('input, textarea, select')) {
    if (control.dataset.hfTyping || control.type === 'hidden') continue
    if (control.tagName === 'SELECT') {
      const wanted = [...control.options].find(option => option.defaultSelected)
      if (wanted && control.value !== wanted.value) control.value = wanted.value
    } else if (control.type === 'checkbox' || control.type === 'radio') {
      if (control.checked !== control.defaultChecked) control.checked = control.defaultChecked
    } else if (control.value !== control.defaultValue) {
      control.value = control.defaultValue
    }
  }
})

// ---------- Discard Draft: FE asks only when something was changed ----------
// A draft that was just made by Edit and not touched since is dropped at once (with the "Draft discarded" toast). Anything else, a draft
// somebody comes back to included, is asked about in a small popover over the button. "Untouched" is kept per draft in this browser
// session, and when in doubt the popover is shown.
// the draft is told by its own key, the first draft key in the route: the route itself changes while the columns of a page load
const hfDraftKey = () => /\(([^()]*IsActiveEntity=false[^()]*)\)/.exec(decodeURIComponent(location.pathname + location.hash))?.[1]
const hfFreshKey = () => 'hf:fresh:' + hfDraftKey()
let hfEditAt = 0
let hfSaveAt = 0
const hfForget = () => { try { if (hfDraftKey()) sessionStorage.removeItem(hfFreshKey()) } catch { /* private mode */ } }
document.addEventListener('click', e => {
  if (e.target.closest?.('[hx-post$="/$edit"]')) hfEditAt = Date.now()
  if (e.target.closest?.('[hx-post$="/$save"]')) hfSaveAt = Date.now()
  // everything but discarding that changes the draft: creating, deleting or pasting rows, actions
  const act = e.target.closest?.('[id$="op-page"] button')
  if (act && !act.matches('[data-hf-confirm-popover]') && (act.hasAttribute('hx-post') || act.hasAttribute('hx-delete') || act.dataset.hfAction === 'paste')) hfForget()
}, true)
document.addEventListener('change', e => { if (e.target.closest?.('[data-hf-field]')) hfForget() }, true)
document.addEventListener('htmx:after:settle', () => {
  if (hfEditAt && Date.now() - hfEditAt < 15000 && hfDraftKey()) {
    hfEditAt = 0
    try { sessionStorage.setItem(hfFreshKey(), '1') } catch { /* private mode */ }
  }
})
const hfDraftUntouched = () => { try { return !!hfDraftKey() && sessionStorage.getItem(hfFreshKey()) === '1' } catch { return false } }

/** FE's confirmation of a small question: a popover over the button with the question and one button. Resolves true when it is pressed. */
function hfConfirmPopover(anchor, { text, ok }) {
  return new Promise(resolve => {
    document.querySelectorAll('.hf-confirm-popover').forEach(p => p.remove())
    const pop = document.createElement('div')
    pop.className = 'hf-confirm-popover'
    pop.setAttribute('role', 'alertdialog')
    pop.innerHTML = '<p class="hf-confirm-popover__text"></p><button type="button" class="fd-button hf-confirm-popover__ok"></button><span class="hf-confirm-popover__arrow" aria-hidden="true"></span>'
    pop.querySelector('p').textContent = text
    const button = pop.querySelector('button')
    button.textContent = ok
    document.body.appendChild(pop)
    const r = anchor.getBoundingClientRect()
    pop.style.bottom = `${window.innerHeight - r.top + 9}px` // FE: the arrow ends 1px above the button
    pop.style.right = `${Math.max(8, window.innerWidth - r.right - 6)}px`
    pop.style.setProperty('--hf-arrow', `${r.left + r.width / 2 - pop.getBoundingClientRect().left}px`)
    anchor.disabled = true // like FE (cancelButton.setEnabled(false)): the button that asked is off while the question is open
    const done = result => {
      pop.remove()
      anchor.disabled = false
      document.removeEventListener('mousedown', outside, true)
      document.removeEventListener('keydown', onKey, true)
      if (!result) anchor.focus?.()
      resolve(result)
    }
    const outside = e => { if (!pop.contains(e.target)) done(false) }
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); done(false) } }
    document.addEventListener('mousedown', outside, true)
    document.addEventListener('keydown', onKey, true)
    button.addEventListener('click', () => done(true))
    button.focus()
  })
}

// ---------- Save waits for what was typed into date and time inputs ----------
// As in Fiori elements, an input holding something that is not a date, time or time zone keeps the draft from being saved: the
// message popover opens instead. A Save clicked while such an input is still being read goes on once the answer is there.
const hfParsedInput = '[data-hf-temporal] input, input[data-hf-parsed]'
const hfReading = new Set()
let hfSaveWaiting = null
document.addEventListener('htmx:before:request', e => { if (e.target.matches?.(hfParsedInput)) hfReading.add(e.target) })
document.addEventListener('htmx:finally:request', e => {
  if (!hfReading.delete(e.target) || hfReading.size || !hfSaveWaiting) return
  const button = hfSaveWaiting
  hfSaveWaiting = null
  setTimeout(() => { if (button.isConnected) button.click() }, 0)
})
const hfUnreadInput = () => hfMessages.list.some(m => m.typed != null && hfOpPage()?.querySelector(`[data-hf-field="${CSS.escape(m.path)}"] input`)?.value === m.typed)
window.addEventListener('click', e => {
  const save = e.target.closest?.('[hx-post$="/$save"]')
  if (!save) return
  for (const input of hfReading) if (!input.isConnected) hfReading.delete(input)
  if (!hfReading.size && !hfUnreadInput()) return
  e.preventDefault()
  e.stopImmediatePropagation()
  if (hfReading.size) { hfSaveWaiting = save; return }
  // (leaving the field for the button can still bring a swap, which closes popovers)
  setTimeout(() => { hfOpenMessages = true; hfOpenMessagePopover() }, 500)
}, true)
// a refused input saves nothing
document.addEventListener('hf:messages', e => {
  if (!(e.detail?.value ?? e.detail)?.set?.some(m => m.typed != null)) return
  const status = hfOpPage()?.querySelector('.hf-draft-status')
  if (status) status.textContent = ''
})

let hfOpenMessages = false
function hfOpenMessagePopover() {
  if (!hfOpenMessages) return
  hfOpenMessages = false
  const popover = document.querySelector('.hf-footer__messages .hf-popover')
  popover?.classList.add('is-open')
  popover?.querySelector('[data-hf-popover-toggle]')?.setAttribute('aria-expanded', 'true')
}
document.addEventListener('htmx:after:settle', hfOpenMessagePopover)
