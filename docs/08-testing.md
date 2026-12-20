# 8. Testing

2Step is tested end to end with **Playwright**, driving a real Chromium with the **built** extension (`dist/`) loaded unpacked. There are no unit tests. The pure functions in `lib/sites.js` and `scripts/site-validation.js` are tested directly by importing them into a spec.

## Running

```bash
npm run build                                   # tests load dist/, so build first
npm test                                        # all specs
npx playwright test tests/security.spec.js      # one file
npx playwright test -g "only plain https"       # by name
npx playwright test --ui                        # interactive runner
npx playwright show-report                      # open the HTML report
```

## Configuration (`playwright.config.js`)

| Setting | Value | Why |
|---------|-------|-----|
| `timeout` | 120 s | Launching a persistent Chromium with an extension is slow |
| `expect.timeout` | 10 s | |
| `workers` | 1 | Each spec starts its own browser with the extension, and running several in parallel is unreliable |
| `fullyParallel` | `true` | Has no effect with one worker |
| `retries` | 2 on CI, 0 locally | |
| `forbidOnly` | on CI | Fails CI if a `test.only` is left in |
| `use.headless` | `false` | Chrome extensions need a headed browser (CI provides a virtual display) |
| `trace` | `on-first-retry` | |
| `reporter` | `html` → `playwright-report/` | |

## How a spec loads the extension

Every spec uses the same pattern:

```js
const context = await chromium.launchPersistentContext('', {
  headless: false,
  args: [
    `--disable-extensions-except=${path.resolve('dist')}`,
    `--load-extension=${path.resolve('dist')}`,
    '--no-sandbox', '--disable-gpu', /* ... */
  ],
});
const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
const extensionId = new URL(worker.url()).host;

const page = await context.newPage();
await page.goto(`chrome-extension://${extensionId}/popup/index.html`);
const ui = page.frameLocator('#sandbox-frame');   // the Vue app lives in the iframe
```

The popup is opened as an ordinary tab at its `chrome-extension://` URL. Where a test needs a particular "current site", it replaces `chrome.tabs.query` in the wrapper page, or posts messages into the frame. The security spec also replaces `chrome.tabs.create` with a recorder, to see exactly which URLs the wrapper agreed to open. It also runs a small local HTTP server to act as "a website".

## Spec files

| File | Tests | Covers |
|------|-------|--------|
| `main.spec.js` | 6 | Popup loads inside its frame and shows status; tab switching; directory search; FAQ accordion; tips |
| `search.spec.js` | 5 | Case-insensitive and partial matching, no-results message, clearing, method badges in results |
| `site-details.spec.js` | 6 | All methods listed, setup guide link, no-2FA message, back button, search preserved, badge styling |
| `components.spec.js` | 15 | Method descriptions, compact badges and "+N", tab bar state, input v-model, site count, icons, hover, footer links, FAQ filters, tip order and colours, scrollbar |
| `data-integration.spec.js` | 14 | `sites.json` and FAQ/tips loading, multi-method sites, documentation links, large queries, status icons, state kept across tabs, no active tab |
| `edge-cases.spec.js` | 13 | Special characters, very long queries, empty search, rapid typing, non-http pages, reopening, repeated clicks, external links, accordion toggling |
| `accessibility.spec.js` | 11 | Keyboard tab navigation, search input keyboard use, loading states, footer, credits and shipped licences, scroll position, priority badges, rapid switching, status icons |
| `security.spec.js` | 37 | See below. Two tests are generated in loops, so this is more than the number of `test(` calls. |
| `background.spec.js` | 11 | The icon's colour and symbol for each state, `www`, subdomains, shared suffixes, trailing dots, non-web pages, navigation and tab switching. Real addresses are answered locally, so no network is needed. |
| `helpers.js` | — | Not a test. `openPopupOn` opens the popup as if a given address were the active tab. |
| `record-test.js` | — | Not a test. A helper that launches the extension and opens the Playwright Inspector for recording new tests. |

### `security.spec.js` in detail

**Message bridge:**

- opens https links the UI asks for, and refuses everything else (`http:`, `javascript:`, `data:`, and so on)
- opens nothing unless the user has just clicked or pressed a key
- never saves over stored tips it couldn't read, and adds early ticks to the saved ones
- saves real tip IDs without duplicates, and rejects lists with unknown IDs or too many entries
- filters corrupted saved tips when reading them back
- survives malformed messages (non-objects, `null`, missing `type`)
- ignores **another frame with the same opaque origin** (a second sandboxed iframe added to the page)
- ignores the wrapper page posting to itself
- the UI only trusts `TAB_DOMAIN` from its own wrapper
- hostile tab domains are harmless (shown as text, never run)

**Frame navigation:**

- a page cannot replace the UI: the iframe trying to navigate itself to an outside page (`evil-plain`, `evil-sandboxed`) is blocked
- every link click goes through the wrapper (no direct navigation from the sandbox)

**Web page isolation:**

- a real website can't `fetch` `manifest.json`, `popup/ui.html`, `popup/index.html` or `sites.json` from the extension, and embedding `popup/index.html` doesn't produce a working popup

**Privacy:**

- tab addresses are not sent, logged or stored. Described step by step in [06-security-and-privacy.md](06-security-and-privacy.md#3-a-runtime-test-watches-real-traffic).

- only the active tab's domain reaches the UI, never the rest of the address
- Chrome blocks fetches, beacons, images and styles sent on purpose from the worker, wrapper and UI

**Poisoned directory data** (runs against a copy of `dist/` with hostile entries spliced straight into `ui-logic.js`):

- entries such as `<img src=x onerror=window.__pwn=1>.evil.com`, with a matching method name and a `javascript:` setup link, render as literal text. Afterwards `window.__pwn` is unset, there are no `<img>` elements, and every `<a href>` is `https://`.
- no setup guide is offered for entries whose documentation is `javascript:` or plain `http:`

**Import validation** (pure function tests of `scripts/site-validation.js`):

- only plain https links are kept (rejects `http:`, `javascript:`, credentials in the URL, invalid input)
- only well-formed domains are kept
- only correctly shaped method lists are kept
- an entry can't take over another site's domain
- control characters are escaped in reports
- broken or cut-down feeds are refused
- new shared suffixes are found, including ones beneath a listed domain, and only the complete Public Suffix List is accepted
- links to other hosts, or to a shared host's subdomains, are reported
- hidden control characters in downloaded text are escaped before printing
- method IDs never reach inherited properties

**Site matching** (pure function tests of `lib/sites.js`):

- nothing beneath a shared suffix inherits its entry, but names with their own entry keep it
- hostnames match by whole labels, including trailing dots and mixed case

## Continuous integration

`.github/workflows/playwright.yml` runs on pushes and pull requests to `main`/`master`:

1. Checkout and Node LTS setup, with an npm cache. **Actions are pinned to commit SHAs**, with Dependabot (`.github/dependabot.yml`) keeping both the npm packages and the action SHAs up to date each week.
2. `npm ci`
3. Restore or cache `~/.cache/ms-playwright`, then `npx playwright install --with-deps`
4. `npm run build`
5. **Check that the committed `popup/` files match the source**, then that `dist/manifest.json`, `dist/background.js`, `dist/lib/sites.js`, `dist/popup/` and `dist/2fa.directory/` must exist
6. `dbus-run-session -- xvfb-run ... npm test`. A virtual X display, because the tests run headed.
7. Upload `playwright-report/` as an artifact (kept for 30 days), even when tests fail

The workflow has `permissions: contents: read` only.

## Writing a new test

- Build first. Tests always use `dist/`, not `src/`.
- Get at the UI through `page.frameLocator('#sandbox-frame')`. Roles and names work well: `getByRole('tab', { name: 'Directory' })`.
- To simulate a current site, use `openPopupOn` from `tests/helpers.js`.
- Close the persistent context in `afterAll` with a timeout guard (`Promise.race([context.close(), settle(5000)])`), because closing can hang on CI.
- `node tests/record-test.js` opens a browser with the extension and the Playwright Inspector for recording interactions.
