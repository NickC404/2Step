# 6. Security and privacy

This document goes deeper than [SECURITY.md](../SECURITY.md). It explains each protection, why it's there, and how the claim that **no data leaves the device** is backed up.

## Threat model

| Asset | Threat | Main protections |
|-------|--------|------------------|
| The user's browsing (tab URLs) | Sent off the device, logged or stored | No external network code, no logging or storage of URLs, privacy test |
| The extension's privileged APIs (`tabs`, `storage`) | A web page or compromised UI tricks the extension into misusing them | Sandboxed UI, wrapper checks origin and source, strict allow-lists for messages |
| The user | Being sent to a malicious page by a poisoned directory entry | A person reviewing new links at import, plus link checks at import, render and open time, and plain-text rendering |
| The extension's own pages | Embedded or read by web pages | No `web_accessible_resources`, `frame-src 'self'` |
| Storage | Filled with junk or growing without limit | Only known tip IDs are saved, and the list can't be longer than the tip list |

## Permissions

| Permission | Why it's needed | What it does **not** grant |
|------------|-----------------|----------------------------|
| `tabs` | Read `tab.url` in the worker (icon) and wrapper (popup) | Reading page content, injecting scripts, reading cookies or history |
| `storage` | Persist ticked tips in `chrome.storage.local` | Sync (not used), access to site storage |

Not requested: `host_permissions`, `activeTab`, `scripting`, `webRequest`, `history`, `cookies`, `identity`, `notifications`. There are no `content_scripts`.

Chrome shows the `tabs` permission to users as "Read your browsing history", because tab URLs are browsing activity. The store privacy policy (`store-assets/privacy-policy.md`) explains how it is used.

## Content Security Policy

```
extension_pages: default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none';
sandbox:         sandbox allow-scripts; default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none';
```

- **`script-src 'self'`** on both: only script files in the package can run. No inline scripts, no `eval` and no remote scripts. (MV3 also forbids remotely hosted code.) The built bundles are external files, and Vue's runtime compiler isn't needed because templates are compiled at build time by `esbuild-plugin-vue3`.
- **`object-src 'none'`**: no plugins.
- **`frame-src 'self'`** on extension pages: the wrapper can only frame the extension's own pages. If something replaced the iframe's `src` with an outside URL, it wouldn't load.
- **`sandbox allow-scripts`**: `ui.html` runs scripts, but with an opaque origin and without `allow-same-origin`, `allow-top-navigation`, `allow-popups`, `allow-forms` or `allow-modals`.

- **`default-src 'none'`** on both: anything not listed is blocked, including images, fonts and media.
- **`connect-src`**: `'self'` for extension pages and the service worker, so the worker can read `sites.json`, and `'none'` for the sandboxed UI. Chrome blocks `fetch`, `XMLHttpRequest`, `WebSocket` and `sendBeacon` to any outside address.
- **`style-src 'self'`** on both: only packaged stylesheets, and no inline styles.
- **`base-uri`, `form-action` and `frame-ancestors`** don't fall back to `default-src`, so they are set to `'none'` as well. The sandbox policy leaves out `frame-ancestors`, because the wrapper has to frame that page.

> **Note:** CSP covers what a page loads: fetches, beacons, images, styles and frames. It doesn't cover opening a tab or navigating the wrapper page itself, and may not cover WebRTC. The extension never navigates the wrapper or uses WebRTC, and opens tabs only through `OPEN_URL`, which needs a recent click or key press.

## Sandbox and wrapper split

The UI is the largest and most complex code: Vue, templating, rendering third-party data. It runs in a context where it **cannot** use `chrome.*` APIs at all. Everything privileged goes through `src/wrapper.js`, which is under 100 lines and easy to review. The wrapper:

1. **Checks the sender**: `event.origin === 'null'` **and** `event.source === sandboxFrame.contentWindow`. A different opaque-origin frame, or the wrapper posting to itself, is ignored.
2. **Checks the message shape**: `event.data` must be a non-null object, and unknown `type`s are ignored.
3. **Allow-lists actions**:
   - `OPEN_URL`: only valid `https` addresses with no username or password, and only when the user has just clicked or pressed a key. Everything else is dropped silently.
   - `SAVE_TIPS`: only an array, no longer than the number of real tips, where **every** element is a known tip ID. Duplicates are removed before writing. Anything else is rejected outright, not partly saved.
   - `GET_TIPS`: whatever is in storage (which could have been corrupted) is filtered back down to known tip IDs before it is returned.
4. **Always replies** to `GET_TAB_DOMAIN` and `GET_TIPS`, even on error, so the UI never hangs.

The UI checks messages **from** the wrapper in the same way: `event.origin` must be the extension's own origin (taken from `window.location.href`) and `event.source` must be `window.parent`. It treats the `TAB_DOMAIN` value as untrusted: it must be a non-empty string, and is only used as a lookup key and displayed as text.

## Untrusted directory data

2FA Directory is a community project, so its data could contain mistakes or, in the worst case, something malicious. There are three layers of defence:

1. **At import** (`scripts/site-validation.js`, used by `scripts/update-sites.js`):
   - domains must match `^[a-z0-9-]+(\.[a-z0-9-]+)+$`, so no markup, spaces or Unicode
   - method IDs must match `^[a-z0-9-]+$`
   - documentation must be `https://`, parse as a URL, and have **no username or password**. This blocks deceptive links like `https://bank.com@evil.example/`, where the real host is `evil.example`.
   - only the `tfa` and `documentation` fields are imported at all
2. **At render** (`App.vue` → `getSiteData`): `documentation` is checked with `isHttpsUrl` again. A failing value is turned into `''`, which also removes it from the `has2FA` calculation, so no setup guide button appears.
3. **At open** (`wrapper.js`): `OPEN_URL` runs `isHttpsUrl` once more, and checks for a recent click or key press, before `chrome.tabs.create`.

On top of this, **all directory strings are rendered with Vue text interpolation (`{{ }}`)**, never `v-html`, so markup in a domain or method name shows up as literal text. The "poisoned directory data" tests inject entries like `<img src=x onerror=...>` and `javascript:` links straight into the built bundle and check that nothing runs and no non-https link appears.

## Isolation from web pages

- There are no `web_accessible_resources`, so a web page cannot `fetch()` `chrome-extension://<id>/manifest.json`, `sites.json` or any other packaged file, or load them in an iframe. This also stops sites detecting that the extension is installed.
- There are no content scripts, so the extension runs no code inside web pages and web pages can't reach it.
- There is no `externally_connectable` and no `runtime.onMessage` listener, so there is no messaging entry point from outside.

`tests/security.spec.js` → "Web page isolation" tests this from a real page.

## What is stored

| Key | Where | Contents | Lifetime |
|-----|-------|----------|----------|
| `doneTips` | `chrome.storage.local` | Array of tip ID strings, for example `["tip-email-first","tip-backup-codes"]` | Until the user unticks them or uninstalls the extension. Not synced. |

Nothing else is persisted. The service worker's cached site list and the popup's state live only in memory.

---

## How we know no data is sent externally

The claim is strong: **2Step never sends tab addresses, or any other data, off the device.** The CSP above makes Chrome block fetches, beacons, images, styles and frames from outside the extension, and the claim is backed by five pieces of evidence.

### 1. Every input and output is accounted for

These are the only places the code reads or writes anything outside its own memory:

| Location | Call | Destination | Carries user data? |
|----------|------|-------------|--------------------|
| `background.js` `readSitesData` | `fetch(chrome.runtime.getURL('2fa.directory/sites.json'))` | The extension's own package (`chrome-extension://<id>/…`) | No: a fixed URL, read-only |
| `background.js` `setTabIcon` | `chrome.action.setIcon({tabId, imageData})` | The browser toolbar | No: just pixels |
| `background.js` `loadSitesData` | `console.error` on failure | Local DevTools console | No: just the error, never a URL |
| `wrapper.js` | `chrome.tabs.query` | Read only | — |
| `wrapper.js` | `postMessage(…, '*')` to `sandboxFrame.contentWindow` | The extension's own iframe, in the same popup | The tab's domain only, never the path, query or fragment, and only to our own frame |
| `wrapper.js` | `chrome.storage.local.get/set('doneTips')` | Local extension storage | Only tip IDs, checked against an allow-list |
| `wrapper.js` | `chrome.tabs.create({url})` | Opens a new tab, **only just after the user clicks or presses a key** | See below |
| `wrapper.js` | `console.error` if `tabs.query` fails | Local DevTools console | The error object only |
| `App.vue` / `SiteDetails.vue` | `window.parent.postMessage` | The wrapper page | Message types, tip IDs, link URLs |

There are no other `fetch`, `XMLHttpRequest`, `navigator.sendBeacon`, `WebSocket`, `EventSource`, `importScripts`, `RTCPeerConnection`, `new Image()`, `chrome.runtime.sendMessage`/`connect`, `chrome.storage.sync`, or analytics or telemetry SDKs.

**User-initiated links.** When the user clicks "Open Setup Guide" or a footer link, the wrapper opens that https URL in a new tab. The destination site gets an ordinary visit, the same as if the user had typed the address. `chrome.tabs.create` sends no `Referer`, and the URL is a fixed value from the bundled data or the source code. It never contains the user's current tab address or any other user data. Nothing is opened automatically.

### 2. A static scan of the shipped build backs this up

This was a one-off check, run by hand. It isn't part of CI.

This scans the files Chrome actually runs (after `npm run build`), not the source:

```bash
cd dist
for p in 'fetch(' 'XMLHttpRequest' 'sendBeacon' 'WebSocket' 'EventSource' 'importScripts' \
         'runtime.sendMessage' 'runtime.connect' 'RTCPeerConnection' 'new Image'; do
  printf "%-22s " "$p"; grep -rlF "$p" background.js lib popup | tr '\n' ' '; echo
done
grep -oE 'fetch\([^)]{0,60}' background.js lib/*.js popup/*.js
grep -ohE 'http://[a-zA-Z0-9./_-]+' background.js lib/*.js popup/*.js popup/*.html | sort -u
```

Result for 1.1.0 (20 December 2026):

```
fetch(                 background.js
XMLHttpRequest
sendBeacon
WebSocket
EventSource
importScripts
runtime.sendMessage
runtime.connect
RTCPeerConnection
new Image
background.js:fetch(chrome.runtime.getURL('2fa.directory/sites.json'

http://www.w3.org/1998/Math/MathML   ← XML namespace strings inside Vue's
http://www.w3.org/1999/xlink           DOM renderer and the SVG icons;
http://www.w3.org/2000/svg             identifiers, never requested
```

The one `fetch` reads the bundled file. The Vue runtime bundled into `ui-logic.js` (the only third-party code in the extension) makes no network calls. The many `https://` strings in `ui-logic.js` are the `documentation` links from the bundled dataset plus the three footer links, and they are only used as `href`s and `OPEN_URL` targets.

### 3. A runtime test watches real traffic

`tests/security.spec.js` → **Privacy → "tab addresses are not sent, logged or stored"** runs the built extension in real Chromium and acts like a user:

1. Starts recording **every network request** in the browser context, including service worker requests, and **every console message**.
2. Visits a local test page whose URL contains a unique marker: `…/page?t=PRIVATE-ADDRESS-TOKEN`. This makes the service worker do its lookup and draw the icon.
3. Opens the popup with that page as the active tab, checks that it shows the site, and clicks through **all four tabs**, then switches back to the page (which fires `onActivated`).
4. **Control check:** makes the service worker fetch one of the extension's own files with a `?worker-control` marker, and asserts that this request **was** recorded. This shows the recorder really does see worker traffic, so an empty result means something.
5. Asserts that:
   - apart from `chrome-extension://` (its own files, including the control request), the page the test visited itself and the browser's own `favicon.ico`, there were **no requests at all**
   - **no console message** contains the marker, so the URL wasn't logged
   - **`chrome.storage.local`** doesn't contain the marker anywhere, so the URL wasn't stored

A second test, **"Chrome blocks fetches, beacons, images and styles from every part of the extension"**, tries to send data on purpose from the service worker, the wrapper and the UI, using `fetch`, and images, beacons and stylesheets where a page is available. It first shows that an ordinary web page reaches a local server all four ways, then asserts that nothing from the extension does.

These tests run on every push and pull request to `main` (see [08-testing.md](08-testing.md#continuous-integration)), so a change that added network traffic or stored URLs would fail CI.

### 4. There's nothing to send to, and no way to load something that could

- The project has no server, API key, analytics ID or endpoint, and no config that names one.
- The only runtime dependency is Vue, bundled at build time. Nothing comes from a CDN.
- `script-src 'self'` (and MV3's ban on remote code) means the extension can't download and run new code later. What is reviewed and scanned is what runs.
- The data is bundled. The only connections to 2FA Directory and the Public Suffix List happen when a **developer** runs `npm run update:sites` on their own machine, and the result is committed and reviewed like any other change.

### 5. Anyone can check it themselves

1. Open `chrome://extensions`, turn on **Developer mode**, and find 2Step.
2. Click **Inspect views: service worker**, open the **Network** tab, then browse normally. The only entries should be `sites.json` and the extension's own scripts, from `chrome-extension://…`.
3. Right-click the toolbar icon → **Inspect popup** for the same view of the popup. You'll see the extension's own files (`index.html`, `wrapper.css`, `wrapper.js`, `ui.html`, `ui-logic.js`, `style.css`) and nothing else.
4. Or run the static scan above against the installed package, which is in Chrome's profile under `Extensions/<id>/<version>/`.

### What this does *not* cover

- **The browser.** Chrome itself contacts the Chrome Web Store to check for extension updates, and may send usage statistics under its own settings. That is Chrome's behaviour, not 2Step's, and happens for every extension.
- **Sites the user chooses to open.** Clicking a setup guide link loads that site, which then has its own privacy policy.
- **Opening tabs.** The CSP doesn't cover `chrome.tabs.create`. The wrapper requires a recent click or key press, but that no user data goes into an opened address rests on the code, review and tests.
- **The static scan isn't automated.** It was run by hand for 1.1.0. The CSP and the two privacy tests are the standing checks, so repeat the scan before a release if you want that evidence for the new version.
