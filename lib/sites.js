// Site matching and link rules shared by the service worker, the popup and the
// import scripts, so they can't disagree. Shipped as-is: background.js imports
// it directly, and the popup bundles include it.

// Suffixes whose subdomains belong to unrelated people or organisations, so a
// lookup never climbs to one of these from a name beneath it. Subdomains with an
// entry of their own still match. A suffix can sit beneath a listed domain
// (app.render.com), leaving the rest of that domain unaffected.
//
// Only suffixes from the Public Suffix List (publicsuffix.org) that affect a
// directory entry belong here. The importer stops when one is missing. The list
// is under the Mozilla Public License 2.0 (see THIRD-PARTY-NOTICES.txt).
export const SHARED_SUFFIXES = new Set([
    'app.render.com',
    'carrd.co',
    'cdn.bubble.io',
    'code-builder-stg.platform.salesforce.com',
    'flt.cloud.muni.cz',
    'gov.uk',
    'members.linode.com',
    'myfritz.net',
    'nodebalancer.linode.com',
    'omg.lol',
    'pro.typeform.com',
    'pythonanywhere.com',
    'square.site',
    'up.railway.app',
    'usr.cloud.muni.cz',
]);

// "WWW.GitHub.com." -> "github.com"
export const cleanDomain = (hostname) => hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');

// Finds the entry for a hostname, or for the nearest parent that covers it.
// Returns { domain, entry }, or null when the directory has no record.
export function findSite(sites, hostname) {
    const parts = cleanDomain(hostname).split('.');
    for (let i = 0; i < parts.length - 1; i++) {
        const domain = parts.slice(i).join('.');
        if (i > 0 && SHARED_SUFFIXES.has(domain)) return null;
        if (Object.hasOwn(sites, domain)) return { domain, entry: sites[domain] };
    }
    return null;
}

// Plain http could be tampered with in transit, and a username or password can
// disguise the real host (https://bank.com@evil.example/).
export function isHttpsUrl(value) {
    if (typeof value !== 'string' || !/^https:\/\//i.test(value)) return false;
    try {
        const { username, password } = new URL(value);
        return !username && !password;
    } catch {
        return false;
    }
}
