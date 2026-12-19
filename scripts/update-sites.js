// Refreshes 2fa.directory/sites.json from the upstream 2FA Directory API.
//
//   npm run update:sites
//   npm run update:sites -- --allow-shrink   accept a much smaller feed
//
// The upstream feed is an array of [name, entry] pairs. We flatten it to a
// domain-keyed map ({ "domain": { methods, ... } }), expanding each entry's
// additional-domains, and sort alphabetically so diffs stay minimal. Sites
// with no 2FA are kept as {} (the popup treats them as "not supported").
// Nothing is written until every check has passed.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { methodConfig } from '../src/methodConfig.js';
import { buildSites, linksToReview, parseSuffixList, printable, shrankTooMuch, uncoveredSuffixes } from './site-validation.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(__dirname, '../2fa.directory/sites.json');
const API = 'https://api.2fa.directory/v3/all.json';
const SUFFIX_LIST = 'https://publicsuffix.org/list/public_suffix_list.dat';

async function download(url) {
  console.log(`Fetching ${url} ...`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res;
}

function warn(title, lines) {
  if (!lines.length) return;
  console.warn(`\n⚠ ${title}`);
  for (const line of lines) console.warn(`  ${printable(line)}`);
  console.warn('');
}

async function main() {
  const { sites, rejected, conflicts } = buildSites(await (await download(API)).json());

  // Sort alphabetically by domain for stable, reviewable diffs.
  const sorted = Object.create(null);
  for (const d of Object.keys(sites).sort()) sorted[d] = sites[d];
  const domains = Object.keys(sorted);

  let prev = {};
  try {
    prev = JSON.parse(await readFile(OUT, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err; // first run
  }
  const prevDomains = Object.keys(prev);

  if (shrankTooMuch(prevDomains.length, domains.length) && !process.argv.includes('--allow-shrink')) {
    throw new Error(`The feed has ${domains.length} domains, down from ${prevDomains.length}. Nothing was written. `
      + 'If that is right, run again with -- --allow-shrink.');
  }

  const rules = parseSuffixList(await (await download(SUFFIX_LIST)).text());
  const suffixes = uncoveredSuffixes(sorted, rules);
  if (suffixes.length) {
    throw new Error(`Unrelated sites beneath these shared suffixes would be given an entry that isn't theirs: ${printable(suffixes.join(', '))}. `
      + 'Nothing was written. Add the suffixes to SHARED_SUFFIXES in lib/sites.js and run again.');
  }

  warn(`Dropped ${rejected.length} value(s) that failed validation:`, rejected);
  warn(`${conflicts.length} domain(s) claimed by more than one entry:`, conflicts);

  // Method IDs the UI can't render (see src/methodConfig.js).
  const unknown = new Set(Object.values(sorted).flatMap((v) => v.methods || []).filter((m) => !Object.hasOwn(methodConfig, m)));
  warn('Unknown method IDs (will render as "Unknown"). Add them to src/methodConfig.js and src/components/SiteDetails.vue:', [...unknown]);

  warn('New or changed setup links that lead to another host. Check each one before committing:', linksToReview(prev, sorted));

  const added = domains.filter((d) => !Object.hasOwn(prev, d));
  const removed = prevDomains.filter((d) => !(d in sorted));

  await writeFile(OUT, JSON.stringify(sorted, null, 4) + '\n');

  console.log(`✔ Wrote ${domains.length} domains to 2fa.directory/sites.json`);
  console.log(`  +${added.length} added, -${removed.length} removed vs previous`);
  if (removed.length) console.log(`  removed: ${removed.join(', ')}`);
  console.log('\nRun `npm run build` to copy the refreshed data into dist/.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
