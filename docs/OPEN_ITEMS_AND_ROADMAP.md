# Open items and roadmap

Work that is not part of the initial implementation, which is finished. Each entry says what is missing today, so it can be scheduled without re-reading the code.

## Open items (known gaps against Fiori elements)

### Tree tables

Tree tables read, create and move nodes (`Aggregation.RecursiveHierarchy`, expand/collapse, filters with their ancestors, `initialExpansionLevel`, paged children, Create below the selected node, Cut / Paste). Like FE, a tree lists the active nodes only (a draft child does not show until it is saved). Still missing:

- `Hierarchy.RecursiveHierarchyActions.CopyAction` (copy a node) is not built: CAP does not implement it and there is no FE sample to compare with.
- The extension points (`isNodeMovable`, `isMoveToPositionAllowed`, `isNodeCopyable`, ...) are functions of an FE app's own JavaScript; they wait for the frontend extensibility item of the roadmap.

### Intent-based navigation

Built: the source passes the page's (or the selected row's) properties as parameters (`Mapping`, `RequiredProperties`), the target applies startup parameters (a filter field filters; the **semantic key** opens the Object Page, the technical key alone only filters, as FE does), in the local launchpad sandbox between htmx and Fiori elements apps, in both directions (checked by clicking through: an htmx button or book page opens the FE Books app filtered by the author, or on the book). Also built: `sap-xapp-state` (written by the launchpad adapter, read at the target), the path-prefixed copies, `SemanticObjectMapping` / `SemanticObjectUnavailableActions` and `isNavigationSupported` (a button of an intent no tile serves, "Show Reviews" in the Authors sample, is hidden in both kinds of app). Outside a launchpad nothing can say whether a target exists, so the button stays and the click shows an error (covered by a test). Still missing:

- The link and cell forms are covered by unit tests and the scripted launchpad runs only; they are not compared with an FE sample.

### Response compression

Built: pages, fragments, `$table` rows and the CSV export (one-shot `text/html` and `text/csv` bodies of 1 KB or more) are compressed with zstd, else brotli, else gzip, by what the client accepts (`lib/compression.js`, wired in `HtmxAdapter`). It wraps `res.send` only, so the SSE stream (`res.write`) is never buffered; `HEAD`, 204/304, a response that already has an encoding or `Cache-Control: no-transform` are left alone; `Vary: Accept-Encoding` and a weak ETag made before compressing (a conditional request gets its 304 without compressing). The static assets use the same module (zstd added). `cds.htmx.compression: false` turns the page compression off. Behind the `@sap/approuter` the browser's `Accept-Encoding` reaches the app and the approuter leaves an encoded response alone (checked with the local harness: the 45 KB Books page is 4 KB with every encoding, the same through the approuter and direct). Tests: `test/integration/response-compression.test.js`.

### Out of scope

Fiori elements features that are not planned (the full list is under [Known deviations](fiori-elements-parity.md#known-deviations)).

- **Share / header action menu**: the share menu of the page header (send e-mail, save as tile, Microsoft Teams, ...).
- **Related apps**: the "Related Apps" action of the header.

## Roadmap (future work, not scheduled)

Each item needs the preceding phases done; Custom Pages also needs a design first.

- **Frontend extensibility** (design doc §6): fragment templates + sanitizer, building blocks, all FE V4 manifest extension points, `hx-fiori` controller-extension façade + ExtensionAPI, server extension SPI, coverage entries (custom pages are the next item). Includes personalization: saved view variants and the UI5 flexibility features (saved views are browser-local today), and the "Group" tab of Adapt Filters, since FE saves how the filter fields are grouped in the variant as well (needs an FE sample to follow). Re-verify the parity matrix against the UI5 SDK first.
- **Responsive support**: the pages adapt to the device (phone, tablet, desktop), following the SAP UI5 controls. Only controls that have responsive support in UI5 are covered; controls UI5 itself does not make responsive, for example `sap.ui.table.TreeTable` and the grid table, are ignored and keep their desktop rendering.
  - **Built** (compared with the FE Manage Catalogs and Manage Books apps from 375px up): the Flexible Column Layout by the width of the layout (below 600px one column, the deepest; below 960px at most two); forms in FE's columns by their width (1, 3 from 600px, 4 from 1024px, 6 from 1440px, read from the DOM of the FE apps); table toolbars that move their items from the end into a "..." menu until the rest fits (`hfFitToolbar` in `public/htmx-fiori.js`), as the UI5 overflow toolbar does; on a phone, the Object Page header actions but Edit in a "..." menu and a smaller title; the header data point in FE's style; collapse and pin buttons, and the header content going away when the page is scrolled (unless pinned), with the arrow saying what a click does; section titles and card padding aligned with FE; the filter bar stacked, dialogs full screen, 2.75rem touch targets; table columns dropped by `UI.Importance` and width (`columnBreakpoints()` in `render/table.js`; FE does not pop them in either); no sideways scrolling of the page. Tests: `test/e2e/responsive-object-page.spec.js`.
  - **Still missing:** an overflow menu for the anchor bar (it scrolls sideways); a table wider than a phone is cut at its section instead of scrolling inside it; a check on real phones and tablets (only Edge).
- **Custom Pages (non-standard FE floorplans)**: not started; needs a design and developer documentation first, then agreement, before any implementation. Scope to be defined in that design (what FE's flexible programming model calls custom pages / `sap.fe.core.fpm` targets, how they are registered, routed, composed from building blocks and extended).
- **SSE across multiple instances (Redis pub/sub)**: not started.
  - **Today:** the SSE connections and the side-effect events live in the memory of one process (`lib/sse/channels.js`, `lib/sse/side-effects-engine.js`, `lib/sse/stream.js`). With one instance every event reaches every connected client. With several deployed instances (scaled out on BTP / Cloud Foundry, Kubernetes) it breaks: an event raised by a request on instance A only reaches the clients connected to A, the clients on B and C never see it.
  - **Redis is only required with more than one instance.** A single instance (local development, tests, a one-instance deployment) needs no Redis and nothing to configure; the in-process delivery is complete there. Redis is needed only once the app runs as two or more instances.
  - **Design:** the side-effect events are published to a Redis pub/sub channel instead of being delivered straight to the local connections. Every instance subscribes, receives the same event, and broadcasts it to its own connected clients. The in-process delivery stays the default (no Redis configured, single instance), so local development and tests need nothing extra.
  - **To decide:** the event envelope on the channel (the same payload the stream writes, plus the origin instance so the publisher can skip or de-duplicate its own delivery), the channel naming per service / tenant so events do not cross tenants, reconnect and resubscribe when Redis drops (events in the gap are lost, pub/sub does not replay; clients refetch on reconnect), the `Last-Event-ID` handling when a client reconnects to a different instance, and the configuration (`cds.requires` entry, reusing the Redis service binding of the app where there is one).
  - **Tests:** two instances on one Redis, an event raised on one reaching a client on the other, no duplicate on the publishing instance, the fallback without Redis, and a Redis restart while clients are connected.
