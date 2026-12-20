# 1. Overview

## What 2Step does

2Step answers three questions about the website you are on:

1. **Does this site support two-factor authentication?**
2. **If it does, which methods are offered, and how strong is each one?**
3. **Where do I go to turn it on?**

It answers them in two places:

- **The toolbar icon.** It changes colour for every tab as you browse, so you get the answer without opening anything.
- **The popup.** Click the icon for the full details of the current site, a searchable directory of every known site, a FAQ about 2FA, and a checklist of security tips.

## Main ideas

### Entirely local

The 2FA dataset is bundled into the extension at build time. Checking a site is a dictionary lookup in memory, so tab addresses never leave the device. There is no backend, no analytics and no account. The only data written to disk is the list of ticked tips, which goes in `chrome.storage.local`.

### Least privilege

The extension asks for two permissions, `tabs` (to read tab URLs) and `storage` (for the tips checklist). It has no host permissions, no content scripts and no web-accessible resources. Websites cannot see that it is installed, read its files or inject anything into it.

### Untrusted third-party data

The site data comes from a community project. 2Step treats it as untrusted. It is validated when imported, checked again before any link is shown, and always rendered as plain text. See [06-security-and-privacy.md](06-security-and-privacy.md).

### Sandboxed UI

The popup interface, the most complex code in the extension, runs in a sandboxed page with an opaque origin and no Chrome API access. A small wrapper script does the privileged work for it. A bug in the UI layer therefore cannot reach `chrome.*` directly. See [02-architecture.md](02-architecture.md).

## Three site states

Everything in 2Step comes down to classifying a domain into one of three states. This distinction is used throughout the code:

| State | Meaning | Toolbar icon | Popup banner |
|-------|---------|--------------|--------------|
| **Supported** | Listed in the directory with at least one method or a setup guide link | Green shield with a tick | Green, "2FA Supported" |
| **Listed, not supported** | Listed in the directory with no methods and no setup guide | Red shield with a cross | Red, "2FA Not Supported" |
| **Not listed** | No directory entry for this domain or any parent domain | Grey shield, no symbol | Grey, "Not in the 2FA Directory" |

A fourth case, **uncheckable**, covers pages that aren't `http(s)` (for example `chrome://` pages, the new tab page and `file://` URLs). These get a grey icon and a "This page can't be checked" message in the popup.

An unlisted site is deliberately shown in grey, not red. Being missing from the directory says nothing about whether the site offers 2FA.

## Repository map

```
2Step/
├── manifest.json            MV3 manifest: permissions, CSP, popup, service worker, sandbox
├── background.js            Service worker: per-tab toolbar icon (not bundled, shipped as-is)
│
├── lib/sites.js             Site matching, shared suffixes and link check, used by the worker, popup and importer
│
├── src/                     Popup source (bundled by esbuild)
│   ├── wrapper.js           Privileged popup script: message bridge to chrome.* APIs
│   ├── ui.js                Vue entry point: createApp(App).mount('#app')
│   ├── App.vue              Root component: tabs, directory search, FAQ, tips, footer
│   ├── methodConfig.js      Label, strength, colours and description for each 2FA method ID
│   ├── input.css            Tailwind entry, design tokens (light/dark), global CSS
│   └── components/
│       ├── TabBar.vue       Accessible tab list with arrow/Home/End keys
│       ├── SiteDetails.vue  Status banner, ranked method list, setup guide button
│       ├── MethodBadge.vue  Compact method ID pill used in search results
│       └── Input.vue        Labelled text input with v-model
│
├── popup/                   What Chrome loads for the popup (build outputs are committed)
│   ├── index.html           Wrapper page: a single <iframe id="sandbox-frame">
│   ├── wrapper.css          Styles for the wrapper page
│   ├── ui.html              Sandboxed page that hosts the Vue app
│   ├── wrapper.js           ← built from src/wrapper.js
│   ├── ui-logic.js          ← built from src/ui.js and its imports
│   └── style.css            ← built by Tailwind from src/input.css
│
├── THIRD-PARTY-NOTICES.txt  Credits and licences for included data and libraries, shipped
├── 2fa.directory/sites.json Bundled 2FA dataset, keyed by domain
├── faq/tips-faq.json        FAQ entries, FAQ categories and security tips
├── icons/                   Static icons (16/32/48/128) used by the manifest
│
├── scripts/
│   ├── build.js             esbuild: src/ui.js → popup/ui-logic.js, src/wrapper.js → popup/wrapper.js
│   ├── update-sites.js      Downloads and validates the 2FA Directory feed → sites.json
│   ├── site-validation.js   Import checks, shared with the security tests
│   ├── copy-files.js        Copies a named list of files into dist/
│   ├── package.js           Zips dist/ into 2step-<version>.zip for the Web Store
│   ├── gen-icons.js         Renders icons/*.png and store-assets/store-icon.png
│   └── gen-store-assets.js  Renders Web Store screenshots and the promo tile
│
├── tests/                   Playwright end-to-end tests against the built dist/
├── store-assets/            Web Store listing copy, privacy policy, images
├── .github/                 CI workflow, Dependabot, issue templates
└── dist/                    Build output loaded into Chrome (git-ignored)
```

## Tech stack

| Concern | Tool |
|---------|------|
| UI framework | Vue 3 (Composition API, `<script setup>`, single-file components) |
| Styling | Tailwind CSS 4 (`@tailwindcss/cli`) with `light-dark()` design tokens |
| Bundling | esbuild with `esbuild-plugin-vue3` |
| Testing | Playwright, driving a real Chromium with the unpacked extension loaded |
| CI | GitHub Actions (`.github/workflows/playwright.yml`) |
| Runtime | Chrome 123 or later (`minimum_chrome_version`) |

Vue is the only runtime dependency, and it is bundled into `popup/ui-logic.js`. Nothing is loaded from a CDN.
