# 2. Architecture

2Step runs code in three separate JavaScript contexts. Each has different privileges, and they communicate only in limited, well-defined ways.

```
┌──────────────────────────────────────────────────────────────────────────┐
│ Chrome                                                                   │
│                                                                          │
│  ┌─────────────────────────────┐                                         │
│  │ Service worker              │   chrome.tabs.onUpdated / onActivated   │
│  │ background.js               │◄──────────────── tab events             │
│  │                             │                                         │
│  │ fetch(2fa.directory/        │   chrome.action.setIcon({tabId, ...})   │
│  │       sites.json)           │────────────────► toolbar icon per tab   │
│  └─────────────────────────────┘                                         │
│                                                                          │
│  Popup (opens when the toolbar icon is clicked)                          │
│  ┌────────────────────────────────────────────────────────────────────┐  │
│  │ popup/index.html  +  popup/wrapper.js      origin: chrome-extension│  │
│  │ Privileged: chrome.tabs, chrome.storage                            │  │
│  │                                                                    │  │
│  │   ▲ postMessage                                    postMessage │   │  │
│  │   │ GET_TAB_DOMAIN, GET_TIPS,        TAB_DOMAIN, TIPS_DATA         ▼   │  │
│  │   │ SAVE_TIPS, OPEN_URL                                            │  │
│  │  ┌──────────────────────────────────────────────────────────────┐  │  │
│  │  │ <iframe id="sandbox-frame" src="ui.html">                    │  │  │
│  │  │ popup/ui.html + ui-logic.js (Vue app)       origin: "null"   │  │  │
│  │  │ Unprivileged: no chrome.* APIs, no storage, cannot navigate  │  │  │
│  │  │ Bundles its own copy of sites.json and tips-faq.json         │  │  │
│  │  └──────────────────────────────────────────────────────────────┘  │  │
│  └────────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────────┘
```

The service worker and the popup never message each other. Each loads the site data separately: the worker fetches the JSON file at runtime, and the UI has it compiled into its bundle. Neither needs anything from the other.

## The manifest

`manifest.json` defines this layout:

```json
{
  "manifest_version": 3,
  "minimum_chrome_version": "123",
  "permissions": ["tabs", "storage"],
  "content_security_policy": {
    "extension_pages": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none';",
    "sandbox": "sandbox allow-scripts; default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';"
  },
  "action": { "default_popup": "popup/index.html", ... },
  "background": { "service_worker": "background.js", "type": "module" },
  "sandbox": { "pages": ["popup/ui.html"] }
}
```

| Key | Effect |
|-----|--------|
| `permissions: tabs` | Lets the worker and wrapper read `tab.url`. Without it, `url` is missing from tab objects. |
| `permissions: storage` | Gives access to `chrome.storage.local` for the tips checklist. |
| `action.default_popup` | Clicking the toolbar icon opens `popup/index.html`, the wrapper. |
| `background.service_worker` | `background.js` runs as a module service worker, so it can import `lib/sites.js`. |
| `sandbox.pages` | `popup/ui.html` is served as a **sandboxed** page: unique opaque origin (`"null"`), no `chrome.*` extension APIs, no `localStorage` or cookies. |
| `content_security_policy.extension_pages` | For the wrapper page: scripts, styles, requests and frames only from the extension itself, and nothing else (images, fonts, plugins) at all. |
| `content_security_policy.sandbox` | For `ui.html`: the `sandbox allow-scripts` directive (scripts run, but no same-origin access, top-level navigation, popups, forms and so on), scripts and styles only from the package, and no fetches, images or frames. |
| `minimum_chrome_version: 123` | Needed for the CSS `light-dark()` function used by the theme (see [04-popup-ui.md](04-popup-ui.md#theming)). |

Note what's absent: no `host_permissions`, no `content_scripts`, no `web_accessible_resources`, no `externally_connectable`. The extension never touches page content, and web pages cannot reach the extension.

## Context 1: the service worker

`background.js` is shipped as-is (it is not bundled). It:

- listens for `chrome.tabs.onUpdated` (only when `status === 'complete'`) and `chrome.tabs.onActivated`
- lazily fetches and caches `2fa.directory/sites.json` from the extension package
- works out the tab's domain, classifies it, draws a 32×32 shield on an `OffscreenCanvas`, and sets it as that tab's action icon

MV3 service workers are stopped when idle, so the cached dataset is lost every time this happens and is fetched again on the next event. The fetch is local (`chrome-extension://…`), so this is cheap. Full details are in [03-background-worker.md](03-background-worker.md).

## Context 2: the wrapper page

`popup/index.html` is a minimal 400×600 page containing a single iframe and a module script, `popup/wrapper.js` (built from `src/wrapper.js`). The wrapper:

1. points the iframe at `ui.html`
2. listens for `message` events and acts only on ones from its own sandboxed frame
3. does four privileged jobs for the UI: read the active tab's domain, open a link in a new tab, read the saved tips, and save tips

It also bundles `faq/tips-faq.json`, but only to get the list of valid tip IDs for validating `SAVE_TIPS` and `TIPS_DATA`.

## Context 3: the sandboxed UI

`popup/ui.html` loads `style.css` and `ui-logic.js`, the Vue application built from `src/ui.js`. Because the page is listed under `sandbox.pages`, it:

- has the origin `"null"`, so it cannot use `chrome.storage`, `chrome.tabs` or any other extension API
- cannot navigate the top-level page or open new windows (`sandbox` has no `allow-top-navigation` or `allow-popups`)
- cannot read the wrapper's DOM (different origin)

`window.location.href` still shows the real `chrome-extension://<id>/popup/ui.html` URL, though. The UI uses this to work out which origin its legitimate parent has (see below).

The full site dataset and FAQ are imported straight into the bundle (`import sitesData from '../2fa.directory/sites.json'`), so the UI can search and render with no further messages.

## Message protocol

All popup communication uses `window.postMessage` between the wrapper and its iframe. Messages are plain objects with a `type` field.

### UI → wrapper

| `type` | Payload | Wrapper behaviour | Reply |
|--------|---------|-------------------|-------|
| `GET_TAB_DOMAIN` | none | `chrome.tabs.query({active: true, currentWindow: true})` | Always sends `TAB_DOMAIN`. The wrapper takes the hostname from the address and sends only that, or `null` for pages that aren't `http(s)`, on error, or if there is no tab |
| `GET_TIPS` | none | Reads `chrome.storage.local` key `doneTips`, keeps only real tip IDs, removes duplicates | Always sends `TIPS_DATA`, with `ids: null` if the tips couldn't be read |
| `SAVE_TIPS` | `ids: string[]` | Saves only if `ids` is an array no longer than the number of tips and every entry is a known tip ID. Duplicates are removed before saving. | None |
| `OPEN_URL` | `url: string` | Calls `chrome.tabs.create({url})` only if `url` is a valid `https` address with no username or password, **and** the user has just clicked or pressed a key (`navigator.userActivation.isActive`) | None |

### Wrapper → UI

| `type` | Payload | UI behaviour |
|--------|---------|--------------|
| `TAB_DOMAIN` | `domain: string \| null` | A non-empty string is looked up. Anything else shows the "can't be checked" state. |
| `TIPS_DATA` | `ids: string[] \| null` | Replaces the ticked tips list, then replays any ticks the user made before the reply arrived. `null` is ignored, and nothing is saved for that session. |

### Origin and source checks

Both ends check **who** sent a message, not just what it says.

**Wrapper (`src/wrapper.js`)** accepts a message only if:

1. `event.origin === 'null'`: it came from a sandboxed (opaque-origin) context, **and**
2. `event.source === sandboxFrame.contentWindow`: it came from *our* iframe. Any other opaque-origin frame (for example, another sandboxed iframe) also reports `'null'`, so the origin check alone is not enough. **And**
3. `event.data` is a non-null object.

**UI (`src/App.vue`, `onMounted`)** accepts a message only if:

1. `event.origin === new URL(window.location.href).origin`, i.e. it came from this extension's own `chrome-extension://<id>` origin, **and**
2. `event.source === window.parent`, **and**
3. `event.data` is a non-null object.

### Why `targetOrigin` is `'*'`

Both sides send with `postMessage(msg, '*')`. This looks loose, but there's a reason for it:

- The sandboxed frame's origin is opaque, and an opaque origin cannot be named as a target. Passing the string `'null'` makes `postMessage` throw `SyntaxError: Invalid target origin`, so the message is never delivered. That's why the wrapper uses `'*'`.
- The wrapper always calls `sandboxFrame.contentWindow?.postMessage(...)` on the specific frame's window, and reads `contentWindow` at send time. Navigating from `about:blank` to `ui.html` creates a new `Window` object, so a reference captured earlier would be stale. Delivery therefore stays limited to that one window.
- The UI posts to `window.parent`. Its CSP (`frame-src 'self'`) and the lack of `web_accessible_resources` mean only extension pages can embed `ui.html`.
- The receiving side's origin and source checks are the real protection. None of the messages contain secrets. The most sensitive one, `TAB_DOMAIN`, goes only to the wrapper's own frame.

## Popup start-up timeline

```
t=0   Chrome opens popup/index.html (400×600)
      wrapper.js runs: sets iframe.src = 'ui.html', installs message listener
      │
      ├─ ui.html loads (sandboxed) → style.css, ui-logic.js
      │   Vue mounts App.vue
      │   currentSite = { loading: true }  → spinner in the header and the Current tab
      │   onMounted():
      │     if window.parent === window → setUncheckable(), stop   (opened outside the wrapper)
      │     install message listener (origin + source checks)
      │     postMessage GET_TAB_DOMAIN  → parent
      │     postMessage GET_TIPS     → parent
      │     setTimeout(1500ms): if still loading → setUncheckable()
      │
      ├─ wrapper receives GET_TAB_DOMAIN → chrome.tabs.query → postMessage TAB_DOMAIN
      ├─ wrapper receives GET_TIPS    → chrome.storage.local.get → postMessage TIPS_DATA
      │
      ├─ UI receives TAB_DOMAIN → getSiteData(hostname) → Current tab renders SiteDetails
      └─ UI receives TIPS_DATA → applySavedTips(ids)
```

The 1.5 second timeout is a safety net. If the wrapper's reply never arrives, the popup shows "This page can't be checked" rather than a spinner that never stops. A late `TAB_DOMAIN` still replaces this state.

## Where each piece of data lives

| Data | Service worker | Wrapper | Sandboxed UI | Disk |
|------|----------------|---------|--------------|------|
| `sites.json` | Fetched at runtime and cached in a module variable | — | Compiled into `ui-logic.js` | Shipped in the package |
| `tips-faq.json` | — | Compiled into `wrapper.js` (tip IDs only used) | Compiled into `ui-logic.js` | Not shipped as a separate file |
| Active tab URL | Read from tab events, used, then discarded | Read on request, cut down to the domain, then discarded | Never receives it. Holds only the domain while the popup is open | Never written |
| Ticked tips | — | Read and write through `chrome.storage.local` | Held in memory (`doneTipIds`) | `chrome.storage.local['doneTips']` |
