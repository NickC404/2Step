# 7. Build and release

## Requirements

- Node.js (CI uses the current LTS)
- npm
- `zip` on the PATH (used by `npm run package`)
- Playwright's Chromium, for tests and asset generation: `npx playwright install chromium`

## npm scripts

| Script | Command | What it does |
|--------|---------|--------------|
| `build` | `build:css && build:js && copy-files` | Full production build into `dist/` |
| `build:css` | `tailwindcss -i ./src/input.css -o ./popup/style.css` | Compiles Tailwind, scanning `src/**/*.{js,vue}` and `popup/**/*.html` for classes |
| `build:js` | `node scripts/build.js` | esbuild: bundles the Vue app and the wrapper |
| `dev` | `node scripts/build.js --dev` | Watches and rebuilds the JavaScript (unminified) and CSS (see note) |
| `copy-files` | `node scripts/copy-files.js` | Assembles `dist/` from a named list of files. **A new shipped file must be added to that list.** If it contains somebody else's work, add its licence to `THIRD-PARTY-NOTICES.txt` too. |
| `update:sites` | `node scripts/update-sites.js` | Refreshes `2fa.directory/sites.json` from upstream ([05-data.md](05-data.md#refreshing-the-site-data)) |
| `gen:icons` | `node scripts/gen-icons.js` | Renders the static icon PNGs |
| `gen:store-assets` | `node scripts/gen-store-assets.js` | Renders Web Store screenshots and promo tile (needs `dist/`) |
| `test` | `playwright test` | Runs the end-to-end suite against `dist/` |
| `package` | `build && node scripts/package.js` | Builds and zips `dist/` for upload |

> **`dev` note:** `scripts/build.js --dev` watches the JavaScript and starts Tailwind's watcher alongside. Both write to `popup/` and not `dist/`, so load the **repository root** as the unpacked extension while developing.

## The JavaScript build (`scripts/build.js`)

Two esbuild contexts share one config:

```js
{
  bundle: true,
  minify: !isDev,
  format: 'esm',
  define: {
    __VUE_OPTIONS_API__: 'false',                    // smaller Vue: Composition API only
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
    'process.env.NODE_ENV': '"production"'           // or "development" with --dev
  },
  loader: { '.html': 'text' },
  plugins: [vue()]                                   // esbuild-plugin-vue3 compiles SFCs
}
```

| Entry | Output | Includes |
|-------|--------|----------|
| `src/ui.js` | `popup/ui-logic.js` | Vue runtime, all components, `methodConfig.js`, **all of `sites.json`**, **all of `tips-faq.json`** |
| `src/wrapper.js` | `popup/wrapper.js` | Wrapper logic and **`tips-faq.json`** |

Both are loaded with `<script type="module">`. The Vue SFC templates are compiled ahead of time, so the runtime-only build of Vue is used and no `eval`/`new Function` is needed, which is required under `script-src 'self'`.

`background.js` and `lib/sites.js` are **not** processed by esbuild for the worker. They are copied to `dist/` exactly as written.

## The CSS build

Tailwind 4 CLI reads `src/input.css`:

- `@import "tailwindcss" source(none)` brings in the framework and turns off automatic scanning, so the output depends only on the named files
- `@source` lines tell it where to look for class names
- `@theme` overrides the colour palette with `light-dark()` pairs (see [04-popup-ui.md](04-popup-ui.md#theming))
- hand-written rules for the popup size, `v-cloak`, the scrollbar, `<progress>`, reduced motion and forced colours

The output is `popup/style.css`.

## Built files are committed

`popup/wrapper.js`, `popup/ui-logic.js` and `popup/style.css` are **build outputs that are tracked in git**, next to the hand-written `popup/index.html` and `popup/ui.html`. This means a fresh clone is loadable from the root without building. It also means any change under `src/` must be followed by `npm run build`, and the rebuilt files committed, or the repository root will run out-of-date code. CI fails if they don't match. `dist/` is git-ignored.

## `dist/` layout

```
dist/
├── manifest.json
├── background.js
├── lib/sites.js       imported by background.js
├── icons/icon{16,32,48,128}.png
├── popup/
│   ├── index.html      wrapper page
│   ├── wrapper.css
│   ├── wrapper.js      built
│   ├── ui.html         sandboxed page
│   ├── ui-logic.js     built
│   └── style.css       built
└── 2fa.directory/sites.json   read by background.js at runtime
```

## Loading the extension locally

1. `npm install`
2. `npm run build`
3. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose `dist/` (or the repository root during development).
4. After rebuilding, click the reload icon on the extension's card. Close and reopen the popup to pick up UI changes.

Debugging:

- **Service worker:** "Inspect views: service worker" on the extension card.
- **Popup:** right-click the toolbar icon → "Inspect popup". The Vue app is in the `sandbox-frame` iframe, so choose it from the DevTools context dropdown to use the console there.
- **Outside the popup:** you can open `chrome-extension://<id>/popup/index.html` in a normal tab. Opening `ui.html` directly shows the "can't be checked" state, because it detects `window.parent === window`.

## Packaging for the Chrome Web Store

```bash
npm run package
```

`scripts/package.js`:

1. Checks that `dist/manifest.json` exists.
2. Reads `version` from it.
3. Deletes any existing `2step-<version>.zip`, so files removed from `dist/` don't stay in an updated zip.
4. Runs `zip -r -q -X 2step-<version>.zip . -x '*.DS_Store'` **from inside `dist/`**, so `manifest.json` is at the top of the archive as the Web Store requires. `-X` leaves out extra file attributes.

The zip is git-ignored (`*.zip`).

### Release checklist

1. Bump `version` in `manifest.json` (and `package.json` to match).
2. Optionally `npm run update:sites` and review the diff.
3. `npm run build && npm test`.
4. `npm run package`.
5. If the UI changed: `npm run gen:store-assets` and review `store-assets/`.
6. Upload the zip, and update the listing copy (`store-assets/description.txt`) and privacy policy (`store-assets/privacy-policy.md`) if needed.

## Generated assets

### `scripts/gen-icons.js`

Uses Playwright's Chromium as an SVG renderer. It draws the blue shield-and-tick logo (gradient `#2563eb` → `#1d4ed8`) at 16, 32, 48 and 128px and screenshots each with a transparent background into `icons/`. It also renders `store-assets/store-icon.png`: 128×128 with the artwork inside a 96×96 area and 16px of transparent padding (Web Store guidelines). This is done with a viewBox of `-1.3333 -1.3333 26.6667 26.6667`, which scales the 20-unit-tall shield to 96px.

These are the **static** icons. The coloured toolbar icons are drawn at runtime by `background.js`.

### `scripts/gen-store-assets.js`

Builds the store listing images from the **real built extension**:

1. Starts a persistent Chromium context with `dist/` loaded, at a device scale factor of 2, and finds the extension ID from its service worker URL.
2. For each of four shots, opens `popup/index.html` at 400×600 with `chrome.tabs.query` replaced (through `addInitScript`) to return the chosen URL (`github.com` or `archive.org`), runs any steps for that shot (switch to Directory and search "bank", or switch to Tips and tick two boxes), and screenshots it.
3. In a second context at 1× scale, places each popup capture into a 1280×800 HTML layout with a headline, body copy and (for the first) a legend of the green and red toolbar icons, drawn the same way as `background.js`. These are saved as `screenshot-1..4.png`.
4. Renders the 440×280 `promo-small.png` tile.

Run `npm run build` first. The script loads `dist/`.
