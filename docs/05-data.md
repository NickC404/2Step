# 5. Data

2Step ships two JSON files. Neither is downloaded at runtime.

| File | Size | Used by | How |
|------|------|---------|-----|
| `2fa.directory/sites.json` | about 460 KB, 3,371 domains | Service worker | `fetch(chrome.runtime.getURL(...))` at runtime |
| | | Popup UI | `import` compiled into `popup/ui-logic.js` |
| `faq/tips-faq.json` | small | Popup UI | `import` compiled into `popup/ui-logic.js` |
| | | Wrapper | `import` compiled into `popup/wrapper.js` (for the list of valid tip IDs) |

## `sites.json`

### Format

A flat object keyed by domain, sorted alphabetically, with 4-space indentation:

```json
{
    "101domain.com": {
        "methods": ["totp"],
        "documentation": "https://help.101domain.com/kb/setup-two-factor-authentication"
    },
    "123-reg.co.uk": {
        "methods": ["sms", "totp", "u2f"],
        "documentation": "https://www.123-reg.co.uk/support/my-account/how-do-i-enable-2-step-verification-on-my-account/"
    },
    "somesite.com": {}
}
```

| Field | Type | Meaning |
|-------|------|---------|
| *key* | domain string | Lower case, at least two labels, characters `[a-z0-9-]` only |
| `methods` | `string[]` (optional) | 2FA method IDs (see the vocabulary below). Left out when there are none. |
| `documentation` | https URL (optional) | The site's own 2FA setup guide |

An **empty object `{}`** means the site is in the directory and is known **not** to support 2FA. 919 of the 3,371 entries are like this. A **missing key** means 2FA Directory has no record of the site.

If an upstream entry has `additional-domains`, every one of those domains gets its own key with the **same** value (for example `twitter.com` and `x.com`). This is why lookups can be a single key access.

### Method vocabulary

IDs come from 2FA Directory's `tfa` field. Counts are from the current file:

| ID | Sites | Meaning |
|----|-------|---------|
| `totp` | 1,652 | Standard RFC 6238 authenticator app codes |
| `sms` | 1,225 | Code by text message |
| `email` | 527 | Code by email |
| `custom-software` | 447 | A provider-specific app (push approval, own authenticator) |
| `call` | 359 | Code by automated voice call |
| `u2f` | 236 | FIDO U2F / WebAuthn security keys and passkeys |
| `custom-hardware` | 173 | A proprietary hardware token (for example a bank card reader) |

How each one is presented (label, strength, colour, sort order) is defined in `src/methodConfig.js`. See [04-popup-ui.md](04-popup-ui.md#methodconfigjs-method-vocabulary).

### "Has 2FA" rule

The service worker and the popup use the same rule:

```js
has2FA = !!(site.methods?.length || site.documentation)
```

The popup applies it only after checking that `documentation` is an `https://` URL. The import script already guarantees this, so the two give the same answer for the shipped data.

## Matching a URL to an entry

1. Parse with `new URL()` and take `.hostname`. This drops the scheme, port, path, query, fragment and any `user:pass@`, and gives IDNs in punycode.
2. Lower-case it and remove a trailing dot and one leading `www.`.
3. Look up the hostname, then each parent domain in turn, stopping before the bare TLD or a shared suffix. The first hit wins.

So `https://WWW.Gist.GitHub.com:443/foo?x=1#y` → `gist.github.com` → no entry → `github.com` ✔.

Domains that differ only by TLD are separate (`amazon.com` and `amazon.co.uk` each need their own key). An entry also covers the subdomains beneath it, unless they have their own. The exceptions are the hosts in `SHARED_SUFFIXES` in `lib/sites.js`, such as `carrd.co` and `gov.uk`, whose entry must not apply to the sites beneath them. It holds only names from the Public Suffix List, and the importer stops if one is missing.

## `tips-faq.json`

```json
{
  "faqs": [
    {
      "id": "what-is-2fa",
      "category": "basics",
      "question": "What is two-factor authentication (2FA)?",
      "answer": "It's a second check on top of your password...",
      "tags": ["beginner", "definition"],
      "relatedQuestions": ["why-need-2fa", "how-2fa-works"]
    }
  ],
  "tips": [
    {
      "id": "tip-email-first",
      "text": "Start with your email. It unlocks every other account...",
      "category": "priority",
      "priority": "high",
      "showAfter": 0
    }
  ],
  "categories": {
    "basics": { "name": "Basics", "description": "New to 2FA? Start here" }
  }
}
```

| Collection | Count | Fields used by the UI | Fields not used at present |
|------------|-------|-----------------------|----------------------------|
| `faqs` | 20 | `id` (key), `category` (filter), `question`, `answer` | `tags`, `relatedQuestions` |
| `tips` | 12 | `id` (key, storage), `text`, `priority` (sort and colour) | `category`, `showAfter` |
| `categories` | 6 | key, `name` | `description` |

The tip `id`s matter beyond display. They are the **only** values the wrapper lets into storage. Renaming a tip ID means users who had ticked it lose that tick, because the old ID is filtered out the next time tips are read.

## Refreshing the site data

```bash
npm run update:sites   # node scripts/update-sites.js
npm run build          # copy the new data into dist/ and rebuild the UI bundle
```

`scripts/update-sites.js` writes nothing until every check has passed. The checks are in `scripts/site-validation.js`, so `tests/security.spec.js` tests the same functions. It:

1. Downloads `https://api.2fa.directory/v3/all.json`, an array of `[name, entry]` pairs, and the [Public Suffix List](https://publicsuffix.org/). This runs on the developer's machine, never in the extension.
2. Builds each value from an **allow-list** of fields. Every other upstream field is ignored, and values that fail are dropped and reported.

   | Upstream | Local | Validator |
   |----------|-------|-----------|
   | `tfa` | `methods` | `isMethodList`: an array of strings matching `^[a-z0-9-]+$` |
   | `documentation` | `documentation` | `isHttpsUrl`: starts with `https://`, parses, no username or password |

3. Adds `additional-domains`. A site's own domain always beats another entry's claim to it, and clashes are reported. Every domain must pass `isDomain`.
4. **Stops** if the total falls by more than 10%. Use `npm run update:sites -- --allow-shrink` if that is right.
5. **Stops** if the Public Suffix List is incomplete, or if a made-up name beneath any suffix on it would pick up an entry. This also finds suffixes beneath a listed domain, such as `app.render.com`.
6. Warns about method IDs that `methodConfig.js` doesn't know.
7. Lists new or changed setup links that lead to another host, or to a subdomain of a shared host. **Check these by hand.** Validation confirms a link is well formed, not that it leads to the right site, so this review is the real protection against a malicious link. Hidden or non-ASCII characters are printed as `\uXXXX`, so a link can't disguise itself.
8. Sorts by domain, prints what was added and removed, and writes the file.

After refreshing, the "Search N sites" label and the store copy ("over 3,000 sites") may need checking. The label updates itself. The store copy in `scripts/gen-store-assets.js` and `store-assets/description.txt` doesn't.
