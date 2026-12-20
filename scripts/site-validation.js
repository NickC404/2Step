// The feed is third-party data, so each value is checked before it is kept.
// Anything that fails is dropped at import time rather than shipped.
import { findSite, isHttpsUrl } from '../lib/sites.js';

export { isHttpsUrl };

export const isMethodList = (v) => Array.isArray(v) && v.every((m) => typeof m === 'string' && /^[a-z0-9-]+$/.test(m));

export const isDomain = (d) => typeof d === 'string' && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d);

export const VALID = { methods: isMethodList, documentation: isHttpsUrl };

// Upstream field -> local field. This order also defines the key order emitted
// for each site. Only fields the extension uses are imported.
const FIELDS = [
  ['tfa', 'methods'],
  ['documentation', 'documentation'],
];

// Turns the feed's [name, entry] pairs into a domain-keyed map. A site's own
// domain always beats another entry's additional-domains, so an unrelated entry
// can't take over a listed site. Clashes are reported either way.
export function buildSites(entries) {
  if (!Array.isArray(entries)) throw new Error('Unexpected feed: not an array');

  // No prototype, so a domain can never collide with an inherited property.
  const sites = Object.create(null);
  const rejected = [];
  const conflicts = [];
  const add = (domain, value) => {
    if (!isDomain(domain)) {
      rejected.push(`domain: ${JSON.stringify(domain)}`);
    } else if (!(domain in sites)) {
      sites[domain] = value;
    } else if (JSON.stringify(sites[domain]) !== JSON.stringify(value)) {
      conflicts.push(`${domain}: kept ${JSON.stringify(sites[domain])}, ignored ${JSON.stringify(value)}`);
    }
  };

  const additional = [];
  for (const pair of entries) {
    const obj = Array.isArray(pair) ? pair[1] : null;
    if (!obj || !obj.domain) continue;
    const value = {};
    for (const [src, dst] of FIELDS) {
      const v = obj[src];
      if (!v || (Array.isArray(v) && !v.length)) continue;
      if (!VALID[dst](v)) {
        rejected.push(`${JSON.stringify(obj.domain)} ${dst}: ${JSON.stringify(v)}`);
        continue;
      }
      value[dst] = v;
    }
    add(obj.domain, value);
    const extra = Array.isArray(obj['additional-domains']) ? obj['additional-domains'] : [];
    for (const d of extra) additional.push([d, value]);
  }
  for (const [d, value] of additional) add(d, value);

  return { sites, rejected, conflicts };
}

// An empty or cut-down feed should never replace good data.
export const MAX_SHRINK = 0.1;
export const shrankTooMuch = (before, after) => after === 0 || after < before * (1 - MAX_SHRINK);

// Reads the Public Suffix List. An error page or a cut-off download would look
// like a list with nothing to report, so anything but the full list is refused.
const MIN_SUFFIX_RULES = 5000;
export function parseSuffixList(text) {
  const complete = text.includes('===BEGIN ICANN DOMAINS===') && text.includes('===END PRIVATE DOMAINS===');
  const rules = text.split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('//') && !line.startsWith('!'));
  if (!complete || rules.length < MIN_SUFFIX_RULES) {
    throw new Error(`The Public Suffix List is incomplete or not the list at all (${rules.length} rules)`);
  }
  return rules;
}

// Public suffixes where a stranger's name would still pick up an entry. Each is
// tried with a made-up name, through the same lookup the extension uses, so this
// also finds suffixes that sit beneath a listed domain.
export function uncoveredSuffixes(sites, rules) {
  return rules.flatMap((rule) => {
    const { hostname } = new URL(`http://2step-probe.${rule.replace(/^\*\./, '2step-any.')}`);
    const match = findSite(sites, hostname);
    return match ? [`${rule} (gets the entry for ${match.domain})`] : [];
  });
}

// Downloaded text can hold terminal codes or text-reversing characters that
// disguise a line when printed, so anything but plain ASCII is shown as \uXXXX.
export const printable = (text) => text.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// New or changed setup links on a host that doesn't look like the site's own.
// Validation can't tell a wrong destination from a right one, so a person must.
export function linksToReview(previous, next) {
  const review = [];
  for (const [domain, { documentation }] of Object.entries(next)) {
    if (!documentation || previous[domain]?.documentation === documentation) continue;
    const { hostname } = new URL(documentation);
    // The extension's own lookup decides what belongs to the site, so a page on
    // a shared host's subdomain counts as a stranger's.
    if (findSite({ [domain]: {} }, hostname)?.domain !== domain) review.push(`${domain} -> ${documentation}`);
  }
  return review;
}
