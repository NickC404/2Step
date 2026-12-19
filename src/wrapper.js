import faqData from '../faq/tips-faq.json';
import { isHttpsUrl } from '../lib/sites.js';

const sandboxFrame = document.getElementById('sandbox-frame');
sandboxFrame.src = 'ui.html';

const TIPS_KEY = 'doneTips';

// Only the IDs of real tips are ever stored, so the saved list can't grow
// beyond the checklist itself.
const TIP_IDS = new Set(faqData.tips.map(tip => tip.id));
const isTipId = (id) => typeof id === 'string' && TIP_IDS.has(id);

// Always read contentWindow at send time — the navigation from about:blank to the
// sandboxed ui.html (null origin) creates a new Window object, so a reference
// captured before navigation would be stale.
//
// targetOrigin must be '*': the sandboxed frame has an opaque ("null") origin,
// which cannot be named as a target. Passing the string 'null' makes postMessage
// throw a SyntaxError ("Invalid target origin"), so the message is never delivered.
// '*' still only delivers to this specific contentWindow, so it stays scoped.
const postToSandbox = (message) => {
    sandboxFrame.contentWindow?.postMessage(message, '*');
};

// The app only needs the site's domain, so the rest of the address (path, query,
// fragment, any credentials) stays here. Null means a page that can't be checked.
const getWebDomain = (address) => {
    try {
        const { protocol, hostname } = new URL(address);
        return protocol === 'https:' || protocol === 'http:' ? hostname : null;
    } catch {
        return null;
    }
};

// This script allows communication between the sandboxed UI and the background script
window.addEventListener('message', async (event) => {
    // Sandboxed iframes in Chrome extensions have an origin of 'null'
    if (event.origin !== 'null') {
        return;
    }
    // ...and only from our own sandbox frame, not any other opaque-origin window.
    if (event.source !== sandboxFrame.contentWindow) {
        return;
    }
    if (!event.data || typeof event.data !== 'object') {
        return;
    }

    if (event.data.type === 'GET_TAB_DOMAIN') {
        // Always answer, so the app never waits on a reply that isn't coming.
        try {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            postToSandbox({ type: 'TAB_DOMAIN', domain: getWebDomain(tab?.url) });
        } catch (e) {
            console.error('Error fetching tab domain:', e);
            postToSandbox({ type: 'TAB_DOMAIN', domain: null });
        }
    }

    // Open external links on the app's behalf. The sandboxed iframe can't
    // navigate or open tabs itself, so it asks the wrapper to do it. Only plain
    // https URLs are honoured, and only just after a click or key press (a click
    // inside the frame counts for this page too), so nothing opens by itself.
    if (event.data.type === 'OPEN_URL') {
        const url = event.data.url;
        if (isHttpsUrl(url) && navigator.userActivation.isActive) {
            try {
                await chrome.tabs.create({ url });
            } catch (e) {
                console.error('Error opening link:', e);
            }
        }
    }

    // Ticked tips live in extension storage; the sandbox has no storage of its own.
    if (event.data.type === 'GET_TIPS') {
        try {
            const stored = await chrome.storage.local.get(TIPS_KEY);
            const ids = stored[TIPS_KEY];
            postToSandbox({ type: 'TIPS_DATA', ids: Array.isArray(ids) ? [...new Set(ids.filter(isTipId))] : [] });
        } catch {
            // Null, not an empty list: the app mustn't save over tips it couldn't read.
            postToSandbox({ type: 'TIPS_DATA', ids: null });
        }
    }

    if (event.data.type === 'SAVE_TIPS') {
        const ids = event.data.ids;
        if (Array.isArray(ids) && ids.length <= TIP_IDS.size && ids.every(isTipId)) {
            try {
                await chrome.storage.local.set({ [TIPS_KEY]: [...new Set(ids)] });
            } catch { /* ignore */ }
        }
    }
});
