/* cds-htmx-shell: starts a cds-htmx app in a page it does not own.
 *
 *   HtmxShell.start({
 *     root,                                   // element to render into (gets the plugin's `htmx-fiori hf-root` classes)
 *     base: '/cap.managebooks-1.0.0',         // URL prefix of the HTML5 app ('' when served from the origin's root)
 *     app: 'managebooks.htmx@1.0.0',          // sent as X-Htmx-App: which manifest/annotations the backend lays pages out from
 *     service: '/htmx/catalog',               // the @htmx service, relative to `base`
 *     entry: '/htmx/catalog/Books',           // first page when the URL carries no route
 *     adapter,                                // HtmxShellAdapters.standalone() | .flp(ui5)
 *     csrf: true
 *   })
 *
 * Everything the backend sends is HTML for `#app`. The shell only supplies what a rendered page would have supplied itself: the
 * request headers, the (versioned) assets, the texts, the event stream address, and the route <-> URL/hash mapping.
 */
;(function (global) {
  'use strict'

  const loadedScripts = new Set()

  function loadStyle(href, id) {
    return new Promise(resolve => {
      const link = document.createElement('link')
      link.rel = 'stylesheet'
      link.href = href
      if (id) link.id = id
      link.onload = link.onerror = resolve // a missing theme file must not stop the page
      document.head.append(link)
    })
  }

  /** Loads a script once per page. In a launchpad several apps start in one page, each serving the same files below its own prefix
   *  (`base`), so a file is the same one whichever app asked: the key is the path below the prefix. */
  function loadScript(src, base = '') {
    const key = base && src.startsWith(base) ? src.slice(base.length) : src
    if (loadedScripts.has(key)) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = src
      script.async = false
      script.onload = () => { loadedScripts.add(key); resolve() }
      script.onerror = () => reject(new Error('Could not load ' + src))
      document.head.append(script)
    })
  }

  const clientId = () => (global.crypto?.randomUUID ? global.crypto.randomUUID() : 'c' + Math.random().toString(36).slice(2) + Date.now().toString(36))

  function fail(root, message) {
    root.innerHTML = ''
    const strip = document.createElement('div')
    strip.className = 'fd-message-strip fd-message-strip--error'
    strip.setAttribute('role', 'alert')
    strip.innerHTML = '<div class="fd-message-strip__content"><div class="fd-message-strip__text"></div></div>'
    strip.querySelector('.fd-message-strip__text').textContent = message
    root.append(strip)
  }

  const MOTION_RANK = { full: 0, fast: 1, none: 2 }

  /** The motion of the page from the app's setting (`full` | `fast` | `none`; booleans are the old form) and UI5's animation mode
   *  (`full`, `basic`, `minimal`, `none`; the launchpad's, when there is one): the calmer of the two. `basic` and `minimal` keep
   *  motion but shorter, so they are `fast`. */
  function motionFor(app, ui5Mode) {
    const fromApp = app === false || app === 'none' ? 'none' : app === 'fast' ? 'fast' : 'full'
    const fromUi5 = ui5Mode === 'none' ? 'none' : ui5Mode === 'basic' || ui5Mode === 'minimal' ? 'fast' : 'full'
    return MOTION_RANK[fromApp] >= MOTION_RANK[fromUi5] ? fromApp : fromUi5
  }

  async function start(options) {
    const { root, base = '', app, appTitle, service, entry, adapter, csrf = true, startup } = options
    const abort = new AbortController() // every document listener of this start; destroy() removes them, so a second start does not stack them
    const { signal } = abort
    const language = options.language || navigator.language || 'en'
    const id = clientId()
    // dates and times are rendered by the server, in the zone of this browser
    const timeZone = global.Intl?.DateTimeFormat().resolvedOptions().timeZone
    const headers = { 'X-Htmx-Base': base, 'X-Htmx-App': app, 'Accept-Language': language, ...(timeZone && { 'X-Hf-Timezone': timeZone }) }
    const shellUrl = `${base}${service}/$shell`

    let info
    try {
      const res = await fetch(shellUrl, { headers, credentials: 'same-origin' })
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
      info = await res.json()
    } catch (err) {
      fail(root, `The app could not be started (${err.message}).`)
      throw err
    }

    // the container: the same elements a page rendered by the plugin has
    root.classList.add('htmx-fiori', 'hf-root', 'is-compact')
    root.classList.toggle('hf-root--flp', adapter.name === 'flp')
    // motion: the app's (sap.htmx.animations, from $shell) and, in the launchpad, UI5's animation mode; the calmer of the two applies
    const applyMotion = () => {
      const mode = motionFor(info.animations, adapter.animationMode?.())
      root.classList.toggle('hf-no-motion', mode === 'none')
      root.classList.toggle('hf-motion-fast', mode === 'fast')
    }
    applyMotion()
    adapter.onAnimationMode?.(applyMotion)
    root.setAttribute('hx-headers:inherited', JSON.stringify({ ...headers, 'X-Htmx-Client': id }))
    root.innerHTML = '<div id="shell"></div><div id="app"></div><div id="messages"></div><div id="toast"></div><div id="dialogs"></div>'
    const texts = document.createElement('script')
    texts.type = 'application/json'
    texts.id = 'hf-texts'
    texts.textContent = JSON.stringify(info.texts).replace(/</g, '\\u003c')
    const stream = document.createElement('script')
    stream.type = 'application/json'
    stream.id = 'hf-sse'
    stream.textContent = JSON.stringify({ url: `${shellUrl.replace(/\/\$shell$/, '')}/$events?client=${id}&app=${encodeURIComponent(app)}` })
    root.append(texts, stream)

    // assets, at the versioned address the backend named. In the launchpad UI5 already defines the --sap* variables, and the
    // theme follows UI5's.
    // The launchpad's theme is the user's setting (UI5 reports sap_horizon, sap_horizon_dark, the high contrast ones, or an older theme,
    // which maps to the Horizon one of the same kind); outside the launchpad a configured theme wins and `auto` follows the browser.
    const horizonFor = name => !name ? null : info.themes[name] ? name : /hcb/.test(name) ? 'sap_horizon_hcb' : /hcw/.test(name) ? 'sap_horizon_hcw' : /dark/.test(name) ? 'sap_horizon_dark' : 'sap_horizon'
    const dark = global.matchMedia?.('(prefers-color-scheme: dark)')
    const preferred = () => adapter.name !== 'flp' && info.auto ? (dark?.matches ? 'sap_horizon_dark' : 'sap_horizon') : null
    const theme = horizonFor(adapter.theme()) || preferred() || info.theme
    const styles = []
    if (adapter.name !== 'flp') styles.push(loadStyle(info.variables?.[theme] || info.styles.variables, 'hf-variables'))
    styles.push(loadStyle(info.themes[theme], 'hf-theme'), loadStyle(info.styles.common), loadStyle(info.styles.fundamental), ...info.styles.own.map(href => loadStyle(href)))
    await Promise.all(styles)
    const applyTheme = name => {
      const horizon = horizonFor(name)
      if (!horizon) return
      document.getElementById('hf-theme').href = info.themes[horizon]
      const variables = document.getElementById('hf-variables')
      if (variables && info.variables?.[horizon]) variables.href = info.variables[horizon]
    }
    adapter.onTheme(applyTheme)
    if (adapter.name !== 'flp' && info.auto) dark?.addEventListener?.('change', () => applyTheme(preferred()), { signal })

    if (!global.htmx) {
      const meta = document.createElement('meta')
      meta.name = 'htmx-config'
      meta.content = JSON.stringify({ extensions: 'sse' })
      document.head.append(meta)
      await loadScript(info.scripts.htmx, base)
    }
    await loadScript(info.scripts.sse, base)
    if (csrf && global.HtmxCsrf) global.HtmxCsrf.install({ url: shellUrl, headers })
    for (const src of info.scripts.own) await loadScript(src, base)
    global.htmx.process(root)

    // routes: the URL/hash holds the path below `base`. htmx still decides what is a push and what a replace (hx-push-url, HX-Push-Url,
    // HX-Replace-Url) but its history entries are cancelled and handed to the adapter; restoring a page is the adapter's hash event.
    document.addEventListener('htmx:before:history:restore', e => e.preventDefault(), { signal })
    const appElement = document.getElementById('app')
    let current = null
    const toRoute = path => (path.startsWith(base) ? path.slice(base.length) : path)
    // The hash holds the route below the app's service, as in FE (`#/Authors(ID=..)`), and nothing for the entry page: the app's
    // manifest already says where it starts. A page outside the service keeps its full path (`/htmx/other/..`), and the long form
    // of earlier links (`#/htmx/admin/Authors(..)`) is still understood.
    const protocolRoot = '/' + service.split('/')[1] + '/'
    const toHash = path => (path === entry ? '' : path.startsWith(service + '/') ? path.slice(service.length) : path)
    const fromHash = hash => (!hash ? entry : hash.startsWith(protocolRoot) ? hash : service + hash)
    // the target is this start's own element, not '#app': a start the launchpad left behind (its root removed from the page, no headers
    // to inherit) would otherwise render a base-less page into the app that is showing now
    const show = hash => {
      current = hash
      return global.htmx.ajax('GET', base + fromHash(hash), { source: appElement, target: appElement, swap: 'innerHTML' })
    }
    document.addEventListener('htmx:before:history:update', e => {
      const { type, path } = e.detail.history
      e.preventDefault()
      const route = toHash(toRoute(path))
      current = route
      if (type === 'push') adapter.push(route); else adapter.replace(route)
    }, { signal })
    // The launchpad hands the route back through its hash, which may encode it (`(`, `=`, `,` in a key): the hash event of our own push
    // is the same route, not a navigation, and a real one (back, forward) is fetched in the form the server knows.
    const decoded = route => { try { return decodeURIComponent(route) } catch { return route } }
    // an empty route is the entry page (Back to the List Report)
    adapter.attach({ onRoute: route => { if (root.isConnected && decoded(route ?? '') !== decoded(current ?? '')) show(decoded(route ?? '')) } })
    // after htmx has applied the response's <title> (it does that right after htmx:after:swap)
    // Titles as in Fiori elements. Without a launchpad the tab keeps the app's name on every page. In a launchpad the shell gets the
    // app's name on the List Report, and on an Object Page the type name with "<title> (<description>) - <type name>" as the header
    // text, which is what the launchpad puts in the browser tab. In columns the last page says it.
    const syncTitle = () => {
      if (!root.isConnected) return
      const page = [...root.querySelectorAll('.hf-page--op .hf-op-title__text[data-hf-page-title]')].filter(el => !el.closest('[hidden]')).pop()
      if (adapter.name !== 'flp') { if (appTitle) document.title = appTitle }
      else if (page) adapter.setTitle(page.dataset.hfPageType || appTitle, { headerText: page.dataset.hfPageTitle })
      else if (appTitle) adapter.setTitle(appTitle)
    }
    // the shell owns the tab: htmx does not apply a response's <title> (nor htmx-fiori.js an `hf:title`). A launchpad only rewrites
    // the tab when the title it is given changes, so anything else written there would stay.
    root.dataset.hfShell = ''
    document.addEventListener('htmx:before:swap', e => { if (root.contains(e.target)) e.detail.ctx.title = undefined }, { signal })
    document.addEventListener('htmx:finally:swap', e => { if (root.contains(e.target)) syncTitle() }, { signal })
    // a change of the title itself (a field edited in a draft, a pushed side effect): after the new title is on the page
    for (const name of ['hf:title', 'htmx:fe:sideEffects']) document.addEventListener(name, () => setTimeout(syncTitle, 0), { signal })

    // Started by another app's intent with parameters (`startup`): on a first visit without a route the server says where to open, the
    // object's page or the List Report with the parameters as filters (`$startup`), and that route is kept in the hash like any other
    const startupRoute = async () => {
      try {
        const set = entry.split('?')[0].split('/').pop()
        const res = await fetch(`${shellUrl.replace(/\$shell$/, '$startup')}?${new URLSearchParams({ set, params: JSON.stringify(startup) })}`, { headers, credentials: 'same-origin' })
        return res.ok ? (await res.json()).route || null : null
      } catch { return null }
    }
    // a first visit without a route gets the entry page's route, so a reload or a copied link opens the same page
    let first = adapter.current() ?? ''
    const fromStartup = !first && startup && Object.keys(startup).length ? await startupRoute() : null
    if (fromStartup) first = fromStartup
    await show(first)
    const short = toHash(fromHash(first)) // a link in the long form is shown in the short one
    if (short !== first || fromStartup) adapter.replace(short)
    global.HtmxShell.adapter = adapter // the page script reaches the launchpad through it (intent-based navigation)
    document.dispatchEvent(new CustomEvent('hf:ready'))
    return { info, clientId: id, show, destroy() { if (global.HtmxShell.adapter === adapter) global.HtmxShell.adapter = null; abort.abort(); adapter.detach?.(); document.getElementById('sse')?.remove(); root.replaceChildren() } }
  }

  global.HtmxShell = { start, motionFor }
})(window)
