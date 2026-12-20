# 9. Known quirks and loose ends

These are left as they are, either on purpose or because the fix costs more than the problem.

| Quirk | Where | Effect | Why it's left |
|-------|-------|--------|---------------|
| **Some shared hosts pass their result to their customers' sites.** | `SHARED_SUFFIXES` in `lib/sites.js` | A stranger's page at `something.weebly.com` gets Weebly's result, which can be a green tick. | The list holds only names from the Public Suffix List, and hosts such as Weebly, Squarespace and Medium aren't on it. This is deliberate: nothing is added by judgement. The popup names the entry it used. |
| **Sites beneath a shared suffix show as not listed** unless they have their own entry. This includes most `service.gov.uk` sites. | As above | Grey where green might be right. | Saying "unknown" is safer than wrongly saying a site supports 2FA. |
| **`google.com` isn't in the directory**, only some of its subdomains and `gmail.com`. | Upstream data | `accounts.google.com` shows as not listed. | It needs adding to 2FA Directory. |
| **The site dataset ships twice**, as `sites.json` for the worker and compiled into `ui-logic.js` for the popup. | Build | About 460 KB extra before compression. | Sharing it would need another message between the wrapper and UI. |
| **Built files in `popup/` are committed** and can drift from `src/`. | `popup/` | The repository root can run code that doesn't match `src/`. | It keeps a fresh clone loadable. CI fails if they don't match. |
| **Unused data fields**: FAQ `tags` and `relatedQuestions`, tip `category` and `showAfter`, category `description`. | `faq/tips-faq.json` | None. | They could support later features. |
| **`strengthOrder` 3 is unused.** | `methodConfig.js` | None. | It leaves room for another tier. |
| **`OPEN_URL` accepts any https address**, not just ones in the dataset. | `src/wrapper.js` | Matters only if the UI itself were compromised, since only our own frame can send it, and only just after a click or key press. | Checking against known links would mean a third copy of the dataset. |
