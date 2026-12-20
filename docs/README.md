# 2Step: how the extension works

These documents explain how 2Step works inside: what runs where, how the parts talk to each other, where the data comes from, and how the extension is built, tested and released. They describe version 1.1.0 (`manifest.json`).

For a user-facing summary, see the [top-level README](../README.md). For the security policy and how to report a vulnerability, see [SECURITY.md](../SECURITY.md).

## Contents

| Document | What it covers |
|----------|----------------|
| [01-overview.md](01-overview.md) | What 2Step does, the main ideas behind it, and a map of the repository |
| [02-architecture.md](02-architecture.md) | The three runtime contexts (service worker, wrapper page, sandboxed UI), the manifest, and the message protocol between them |
| [03-background-worker.md](03-background-worker.md) | `background.js`: tab events, domain lookup, and the green, red and grey toolbar icon |
| [04-popup-ui.md](04-popup-ui.md) | The Vue popup: start-up sequence, the four tabs, components, state, theming and accessibility |
| [05-data.md](05-data.md) | `sites.json` and `tips-faq.json`: their formats, how a site is matched, the method vocabulary, and how the data is refreshed |
| [06-security-and-privacy.md](06-security-and-privacy.md) | Permissions, CSP, sandboxing, message validation, handling untrusted data, and what is stored |
| [07-build-and-release.md](07-build-and-release.md) | npm scripts, the esbuild and Tailwind pipeline, `dist/`, packaging, and generating icons and store assets |
| [08-testing.md](08-testing.md) | The Playwright suite, how it loads the extension, what each spec covers, and CI |
| [09-known-quirks.md](09-known-quirks.md) | Limitations and loose ends, and why each is left as it is |

## In one paragraph

2Step is a Manifest V3 Chrome extension. It ships a copy of the [2FA Directory](https://2fa.directory/) dataset (about 3,370 domains), so it never makes network requests. A service worker watches tab loads and switches, looks up each tab's domain in that list, and paints a per-tab toolbar icon: green with a tick (2FA supported), red with a cross (listed, but no 2FA), or grey (not listed, or not a web page). Clicking the icon opens a popup. The popup is a small wrapper page that hosts a **sandboxed** iframe running a Vue 3 app. The sandboxed app has no access to Chrome APIs, so it asks the wrapper, through `postMessage`, for the active tab's domain, to open links, and to load and save the Tips checklist. The wrapper checks every request before acting on it.
