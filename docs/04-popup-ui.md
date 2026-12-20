# 4. The popup UI

**Source:** `src/ui.js`, `src/App.vue`, `src/components/*.vue`, `src/methodConfig.js`, `src/input.css`
**Built to:** `popup/ui-logic.js`, `popup/style.css` (loaded by the sandboxed `popup/ui.html`)

The popup is a single Vue 3 application. It uses the Composition API with `<script setup>`, and has no router or store. All state lives in `App.vue` as `ref`s and `computed`s. The popup is a fixed **400 × 600 px** panel (set in both `popup/index.html` and `src/input.css`).

## Entry point

```js
// src/ui.js
import { createApp } from 'vue';
import App from './App.vue';
createApp(App).mount('#app');
```

`ui.html` contains `<div id="app" v-cloak></div>`. The `[v-cloak] { display: none }` rule in `input.css` hides it until Vue mounts, so there's no flash of unstyled content.

## Layout

```
┌──────────────────────────────────────────┐
│ 🛡 2Step                 ● github.com     │ ← header: logo + current-site chip
│ [CURRENT] [DIRECTORY] [FAQ] [TIPS]       │ ← TabBar
├──────────────────────────────────────────┤
│                                          │
│   <main> scrollable tab panel            │
│                                          │
├──────────────────────────────────────────┤
│ Made with ❤️ by Nick Cotterill           │ ← footer
│ Data sourced from 2FA Directory by 2fa…  │
│ Shared domains from the Public Suffix L… │
└──────────────────────────────────────────┘
```

### Header status chip

Once the current site has loaded and has a domain, the header shows a small chip with a coloured dot and the domain (truncated to 160px):

| Condition | Dot colour |
|-----------|------------|
| `has2FA` | emerald 400 |
| `listed` but not `has2FA` | red 300 |
| not listed | white at 60% opacity |

While loading, a white spinner with `role="status"` is shown instead. The chip has an `aria-label` such as "Current site: github.com, 2FA supported".

## State in `App.vue`

| Ref / computed | Type | Purpose |
|----------------|------|---------|
| `currentTab` | `'currentSite' \| 'allSites' \| 'faqs' \| 'tips'` | Which panel is visible. Defaults to `currentSite`. |
| `currentSite` | site object (see below) | Result for the active browser tab |
| `settings.search` | string | Directory search query (bound to the input) |
| `selectedDirectorySite` | site object or `null` | When set, the Directory tab shows details instead of the list |
| `faqs` | `{ loading, faqs, tips, categories }` | Spread from the bundled `tips-faq.json`. `loading` is always `false`. |
| `selectedFaqCategory` | string or `null` | FAQ filter (`null` means all) |
| `doneTipIds` | `string[]` | IDs of ticked tips |
| `matchedDomains` / `filteredSites` / `filteredCount` | computed | Directory search results |
| `searchStatus` | computed string | Screen reader announcement of the results |
| `orderedTips` / `tipsProgress` | computed | Tips sorted by priority, and done/total counts |

### The site object

`getSiteData(domain)` returns this shape, which both `currentSite` and `selectedDirectorySite` use, and which `SiteDetails` renders:

```js
{
  domain: 'github.com',      // lower-cased, leading www. removed (what the user sees)
  has2FA: true,              // methods.length > 0 OR a valid https documentation link
  matchedDomain: '',         // the parent whose entry was used, if any
  listed: true,              // an entry was found for this domain or a parent
  methods: ['sms', 'totp', 'custom-software', 'u2f'],
  documentation: 'https://docs.github.com/...',  // '' unless it starts with https://
  loading: false,
  unknown: false             // true only for uncheckable pages
}
```

`getSiteData` uses the same `findSite()` as the service worker (see [03-background-worker.md](03-background-worker.md#the-suffix-walk)). It also **checks the documentation URL again** with `isHttpsUrl`: anything that isn't plain `https`, or that contains a username or password, becomes `''`, so it can't count towards `has2FA` and no "Open Setup Guide" button is shown. The domain shown is the one the user visited (for example `gist.github.com`). If a parent's entry was used, `matchedDomain` holds it and the details say "Based on the entry for github.com".

`setUncheckable()` sets `{ domain: '', has2FA: false, methods: [], documentation: '', loading: false, unknown: true }`.

## Tab 1: Current

Driven by the `TAB_DOMAIN` reply (see [02-architecture.md](02-architecture.md#popup-start-up-timeline)):

| `currentSite` state | Rendering |
|---------------------|-----------|
| `loading` | Blue spinner, "Checking security..." |
| `unknown` | Info icon, "This page can't be checked", and a hint to use the Directory tab |
| otherwise | `<SiteDetails :site="currentSite" />` |

The wrapper sends only the domain, never the full address. It sends `null` for anything that isn't `http:` or `https:` (`chrome:`, `file:`, `about:` and so on), which leads to `setUncheckable()`.

## Tab 2: Directory

### Empty state

With no query, the panel shows a search icon, the heading "Directory Search", the input (labelled "Search 3,371 sites in the 2FA Directory", with the count formatted using `toLocaleString()`), and a 2×3 grid of **popular sites**: Gmail, GitHub, Amazon, PayPal, X and Outlook. These are hard-coded in `popularSites` and each opens that domain's details.

### Search

```js
const query = settings.value.search.toLowerCase().trim();
Object.entries(sitesData).filter(([domain]) => domain.includes(query));
```

- A plain **case-insensitive substring match on the domain key**. There's no fuzzy matching and no search by company name.
- It runs again on every keystroke. With about 3,400 keys this takes well under a millisecond, so there's no debounce.
- `filteredCount` is the full match count. `filteredSites` is capped at `MAX_RESULTS = 50` for rendering, and the header says "N results for "q" · showing first 50" when the list has been cut short.
- Each result shows a green shield with a tick (2FA) or a grey shield with a cross (no 2FA), the domain, and either up to two `MethodBadge`s plus "+N", or the text "No 2FA". (Unlisted sites can't appear here, because only listed domains are searched.)
- A visually hidden `<p role="status" aria-live="polite">` announces counts such as "12 results for bank, showing the first 50" (WCAG 4.1.3).
- The input sets `autocorrect="off"`, `autocapitalize="off"`, `spellcheck="false"`, `enterkeyhint="search"` and `type="search"`, and sits inside the HTML `<search>` landmark.

### Detail view

Clicking a result sets `selectedDirectorySite = getSiteData(domain)`, and the list is swapped for a "Back to list" button plus `SiteDetails`. Going back clears the selection and, on `nextTick`, returns focus to the search input. The query is kept, so the same results reappear.

## Tab 3: FAQ

- Category pills: "All", then one per key in `faqs.categories` (Basics, Getting Started, 2FA Methods, Troubleshooting, Advanced, Privacy). They are toggle buttons with `aria-pressed` inside a `role="group"`.
- `filteredFaqsByCategory` filters `faqs.faqs` by `category`.
- Each FAQ is a native `<details>`/`<summary>` accordion, so several can be open at once. The keyboard and screen reader behaviour comes from the browser, and the chevron rotates with Tailwind's `group-open:` variant.
- Only `question` and `answer` are shown. The `tags` and `relatedQuestions` fields in the JSON are not used by the UI at present.

## Tab 4: Tips

- A header card with "Security Tips", a "N / M done" counter and a native `<progress>` bar. The bar is blue while in progress and turns emerald once every tip is done, styled through `::-webkit-progress-*` in `input.css`.
- `orderedTips` sorts by `priority`: high, then medium, then low. Array sorting is stable, so tips keep their file order within each priority.
- Each tip card shows a priority dot, a priority label (red, amber or emerald), the tip text as a `<label>`, and a checkbox. Ticked tips are faded and struck through.
- The `category` and `showAfter` fields are not used by the UI at present.

### Saving ticks

The sandbox has no storage, so tips go through the wrapper:

```js
const toggleTip = (id) => {
  flipTip(id);                               // update the UI straight away
  if (tipsLoaded) saveTips();                // postMessage SAVE_TIPS with the full list
  else pendingTipToggles.push(id);
};

const applySavedTips = (ids) => {            // called when TIPS_DATA arrives
  if (!Array.isArray(ids)) return;           // couldn't be read: never save over them
  tipsLoaded = true;
  doneTipIds.value = ids.filter(id => typeof id === 'string');
  if (pendingTipToggles.length) {
    pendingTipToggles.splice(0).forEach(flipTip);   // replay early clicks
    saveTips();
  }
};
```

There is a race to handle. Saving before `TIPS_DATA` arrives would replace the stored list with only the ticks made so far, so nothing is saved until then. Early toggles are queued and **replayed on top of** the saved list. If the stored tips can't be read, ticks last only until the popup closes. Each save sends the **whole** list, not a diff. The wrapper validates it and writes it to `chrome.storage.local['doneTips']`.

## Components

### `TabBar.vue`

An accessible tab list following the WAI-ARIA tabs pattern:

- `role="tablist"` with `aria-label="Extension sections"`. Each button has `role="tab"`, `id="tab-<id>"`, `aria-controls="tabpanel-<id>"` and `aria-selected`.
- **Roving tabindex**: only the selected tab has `tabindex="0"`, and the rest have `-1`.
- Keys: ←/→ move with wrap-around, Home and End jump to the first and last tab. Selection follows focus: `selectTab` emits `update:modelValue` and then focuses the new tab on `nextTick`.
- The panels in `App.vue` have `role="tabpanel"`, `aria-labelledby` and `tabindex="0"`, and use `v-show`, so their state (search text, open accordions) survives switching tabs.

### `SiteDetails.vue`

Takes a single `site` prop. It renders:

1. **Status banner**, from the `status` computed:

   | State | Banner | Heading | Message |
   |-------|--------|---------|---------|
   | `has2FA` | emerald | 2FA Supported | This site can be secured with two-factor authentication. |
   | `listed` only | red | 2FA Not Supported | This site does not currently support 2FA. |
   | neither | grey | Not in the 2FA Directory | 2Step has no record for this site, so it can't say whether 2FA is offered. |

   The heading has `role="status" aria-live="polite"`.

2. **Identity row**: a coloured avatar with the domain's first letter, the domain as an `<h2>`, and a summary ("4 authentication methods available", "No 2FA methods available" or "No directory entry").

3. **Authentication Methods** (when `has2FA` and there are methods). `rankedMethods` maps each ID through `getMethod()` from `methodConfig.js`, adds an inline SVG icon component, and **sorts strongest first** by `strengthOrder`. Each row shows the icon, label, strength pill and description.

4. **Open Setup Guide** button, when `documentation` is set. It is an `<a href>` with `target="_blank" rel="noopener noreferrer"`, but both `click` and middle-`auxclick` are intercepted (`.prevent`), and it posts `OPEN_URL` to the wrapper. The `href` is still there for semantics, hover preview and accessibility. Navigation always goes through the wrapper's https check.

5. **What you can do** (when not `has2FA`): advice to use a strong, unique password, with slightly different text for listed and unlisted sites.

The icons are built with Vue's `h()` render function (`IconHardwareKey`, `IconClock`, `IconPhone`, `IconMail`, `IconVoice`, `IconMessage`, with `IconLock` as the fallback), so no icon library or asset files are needed.

### `MethodBadge.vue`

A small pill used only in directory search results. It shows the method's `shortLabel` (for example `TOTP`, `SMS` or `Security Key`) in its strength colour, both from `methodConfig.js`.

### `Input.vue`

A labelled `<input>` with `v-model` support (`modelValue` / `update:modelValue`). `inheritAttrs: false` with `v-bind="$attrs"` passes attributes such as `type`, `placeholder` and `spellcheck` to the `<input>`, not the wrapping `<div>`.

## `methodConfig.js`: method vocabulary

This is the single source of truth for how each 2FA method ID from the directory is presented:

| ID | Label | Strength | `strengthOrder` | Icon |
|----|-------|----------|-----------------|------|
| `u2f` | Security Key (U2F) | Best | 1 | key |
| `custom-hardware` | Hardware Token | Strong | 2 | key |
| `totp` | Authenticator App (TOTP) | Strong | 2 | clock |
| `custom-software` | Authenticator App | Strong | 2 | phone |
| `email` | Email Code | Fair | 4 | envelope |
| `call` | Voice Call | Fair | 4 | phone handset |
| `sms` | SMS Text Code | Weak | 5 | speech bubble |
| *(anything else)* | ID in upper case | Unknown | 99 | padlock |

`getMethod(id)` lower-cases the ID and falls back to `methodFallback(id)`. `strengthOrder` 3 is unused, which leaves a gap for a future tier. If 2FA Directory adds a method, `scripts/update-sites.js` warns that it needs adding here **and** to the `methodIcons` map in `SiteDetails.vue`.

## Footer and external links

The footer links (author site, 2FA Directory, 2factorauth, Public Suffix List) use the same pattern as the setup guide: a real `href`, with `@click.prevent` and `@auxclick.middle.prevent` calling `openExternal(url)`, which posts `OPEN_URL`. A sandboxed frame cannot open tabs itself (no `allow-popups`), so without this the links would do nothing.

## Theming

`src/input.css` is the Tailwind 4 entry point. Its `@theme` block **redefines Tailwind's own colour tokens** (`--color-gray-*`, `--color-blue-*`, `--color-emerald-*`, `--color-amber-*`, `--color-red-*`, `--color-sky-*`) and adds semantic ones (`--color-surface`, `--color-link`, `--color-header-from/via/to`). Each uses CSS `light-dark(<light>, <dark>)`:

```css
--color-surface: light-dark(#fff, #172030);
--color-gray-900: light-dark(oklch(21% 0.034 264.665), #f3f4f6);
```

With `color-scheme: light dark` on `:root` (and `<meta name="color-scheme">` in both HTML files), the browser picks the right value from the OS setting. Components therefore use a single set of classes such as `bg-surface` or `text-gray-900`, with no `dark:` variants. Note that the gray scale is reversed in dark mode (`gray-900` becomes near-white), which is what keeps text readable. `light-dark()` is the reason `minimum_chrome_version` is 123.

Other global CSS:

- the fixed 400×600 body with `overflow: hidden`. Only `<main>` scrolls.
- a `.custom-scrollbar` (thin, using `scrollbar-color`) for the results list
- **`prefers-reduced-motion: reduce`**: animation and transition durations are cut to 0.01ms everywhere, including the `<progress>` pseudo-element, which `*` doesn't match (WCAG 2.3.3)
- **`forced-colors: active`**: the selected tab gets a thick underline, because Windows High Contrast mode removes the background that normally marks it

## Accessibility summary

| Feature | Implementation |
|---------|----------------|
| Tabs | WAI-ARIA tabs pattern, roving tabindex, arrow/Home/End keys |
| Live updates | `aria-live` on search results and the site status heading; `role="status"` spinners with labels |
| Focus | Visible `focus-visible` outlines everywhere; focus goes back to search after "Back to list" |
| Labels | Every input has a `<label>`; tip text is the checkbox's label; decorative SVGs are `aria-hidden` |
| Semantics | `<header>`, `<main>`, `<footer>`, `<search>`, lists as `<ul>`, `<details>` accordions, native `<progress>` |
| Motion and contrast | Reduced-motion and forced-colours media queries |

`tests/accessibility.spec.js` covers these.
