# 3. The background service worker

**File:** `background.js` (shipped as-is, not bundled; imports `lib/sites.js`)

The service worker has one job: keep each tab's toolbar icon showing that tab's 2FA status, so users can see it without opening the popup.

## Event wiring

Two listeners are registered at the top level of the script. This matters in MV3: listeners must be registered synchronously when the worker starts, so Chrome can wake the worker to deliver events.

```js
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === 'complete' && tab.url) {
        updateAction(tabId, tab.url);
    }
});

chrome.tabs.onActivated.addListener(async (activeInfo) => {
    try {
        const tab = await chrome.tabs.get(activeInfo.tabId);
        if (tab.url) updateAction(activeInfo.tabId, tab.url);
    } catch (e) { /* tab may have closed */ }
});
```

| Event | When it fires | Why it's used |
|-------|---------------|---------------|
| `tabs.onUpdated` with `status === 'complete'` | A tab finishes loading, including tabs loading in the background | Sets the icon for the page that has just loaded. Waiting for `complete` avoids reacting to every intermediate update (title, favicon, `loading`). |
| `tabs.onActivated` | The user switches to a tab | Refreshes the icon for the newly focused tab. Icons are already per-tab, but this covers tabs that loaded before the worker started (for example after install or update). |

`tab.url` is only present because the extension has the `tabs` permission.

## `updateAction(tabId, url)`

```
url missing or not http(s)?  ──yes──►  grey icon, stop
         │ no
         ▼
loadSitesData()   (cached after first load)
         │
findSite(): cleanDomain()  →  lower case, no trailing dot or leading "www."
         │
suffix walk:  a.b.example.co.uk → b.example.co.uk → example.co.uk → co.uk
         │    stop at the first key found in the dataset
         ▼
found?  no  → has2FA = null   (grey)
        yes → has2FA = !!(site.methods?.length || site.documentation)
                         true → green tick, false → red cross
         │
createIconImageData(has2FA)  →  setTabIcon(tabId, imageData)
```

### Loading the dataset

```js
let sitesPromise = null;

function loadSitesData() {
    sitesPromise ??= readSitesData().catch((e) => {
        console.error('Failed to load sites data:', e);
        sitesPromise = null;
        return {};
    });
    return sitesPromise;
}
```

- The file is read from the extension package (`chrome-extension://<id>/2fa.directory/sites.json`). It is a local resource, so no network request leaves the browser.
- The parsed object (about 460 KB of JSON, about 3,370 keys) is cached in a module variable. When Chrome stops the idle worker, the cache goes with it, and the next event loads it again.
- On failure, the error is logged and an empty object `{}` is returned, **without** being cached. Every site then shows as "not listed" (grey) until a later call succeeds.
- The **promise** is cached, not the result, so several events arriving while the worker starts share one read.

### Normalising the domain

The worker passes `new URL(url).hostname` to `findSite()` in `lib/sites.js`, which the popup uses too. It starts with:

```js
export const cleanDomain = (hostname) => hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
```

`URL.hostname` already leaves out the port and credentials, and gives IDNs in punycode.

### The suffix walk

```js
export function findSite(sites, hostname) {
    const parts = cleanDomain(hostname).split('.');
    for (let i = 0; i < parts.length - 1; i++) {
        const domain = parts.slice(i).join('.');
        if (i > 0 && SHARED_SUFFIXES.has(domain)) return null;
        if (Object.hasOwn(sites, domain)) return { domain, entry: sites[domain] };
    }
    return null;
}
```

The walk tries the full hostname first, then removes one label at a time from the left. The loop bound `parts.length - 1` means a bare TLD (`com`, `uk`) is never looked up. Some examples:

| Tab hostname | Lookups attempted (in order) |
|--------------|------------------------------|
| `www.github.com` | `github.com` ✔ |
| `gist.github.com` | `gist.github.com`, `github.com` ✔ |
| `mail.google.co.uk` | `mail.google.co.uk`, `google.co.uk`, `co.uk` |
| `localhost` | nothing (single label), so grey |
| `192.168.1.10` | `192.168.1.10`, `168.1.10`, `1.10`, none listed, so grey |

`SHARED_SUFFIXES` lists domains whose subdomains belong to unrelated people, such as `carrd.co`, `square.site` and `gov.uk`. Every entry comes from the Public Suffix List. The walk stops on reaching one from beneath, so a page at `paypal-login.carrd.co` shows as not listed and doesn't get Carrd's result. The host itself, and subdomains with their own entry, still match. Hosts that aren't on the public list, such as `weebly.com`, still pass their result to the sites beneath them.

Otherwise a subdomain inherits its parent site's status, which is almost always right (for example `docs.github.com` is covered by GitHub's account 2FA). The popup uses the same algorithm (`getSiteData` in `App.vue`), so the icon and popup agree on which entry they matched.

### Classification

| Entry in dataset | `has2FA` | Icon |
|------------------|----------|------|
| No match at any level | `null` | Grey shield, no symbol |
| `{}` (listed, no methods, no docs) | `false` | Red shield, white cross |
| Has `methods` and/or `documentation` | `true` | Green shield, white tick |
| Non-http(s) URL (`chrome://`, `file://`, `about:`, `chrome-extension://`, ...) | `null` | Grey |

## Drawing the icon

`createIconImageData(has2FA)` draws a 32×32 image on an `OffscreenCanvas` (available in service workers, unlike a DOM canvas):

1. **Gradient fill** (top to bottom):
   - supported: `#10b981` → `#059669` (emerald 500 → 600)
   - not supported: `#f43f5e` → `#e11d48` (rose 500 → 600)
   - unknown: `#94a3b8` → `#64748b` (slate 400 → 500)
2. **Shield path**: a point at `(16,2)`, straight shoulders to `(4,6)` and `(28,6)`, straight sides down to `y=16`, then two Bézier curves meeting at the tip `(16,30)`.
3. **Symbol**, a white 3px stroke with round caps and joins:
   - tick: `(11,16) → (15,20) → (21,13)`
   - cross: `(12,12)–(20,20)` and `(20,12)–(12,20)`
   - unknown: no symbol

It returns `ctx.getImageData(0, 0, 32, 32)`. Chrome scales this for the toolbar.

The static icons in `icons/` (a blue shield with a tick, produced by `scripts/gen-icons.js`) are what the manifest declares. They show on the extensions page and in the Web Store, and in the toolbar until the worker sets a tab-specific icon.

## Setting the icon

```js
function setTabIcon(tabId, imageData) {
    return new Promise((resolve) => {
        chrome.action.setIcon({ tabId, imageData }, () => {
            void chrome.runtime.lastError;
            resolve();
        });
    });
}
```

- Passing `tabId` makes the icon apply **only to that tab**, so each tab has its own colour.
- The tab can close while the icon is being worked out (the dataset load is async). In that case `setIcon` fails. The callback form is used on purpose: reading `chrome.runtime.lastError` inside the callback marks the error as handled. With the promise form, Chrome logs "Unchecked runtime.lastError" even if the rejection is caught.

## What the worker does *not* do

- It never stores, logs or sends tab URLs. The URL is a function argument that is dropped once the lookup is done. `tests/security.spec.js` (Privacy) checks this.
- It does not talk to the popup. The popup does its own lookup.
- It does not inject into pages or read page content.
- It does not set a badge or title, only the icon image.
