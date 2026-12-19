// The feed is third-party data, so each value is checked before it is kept.
// Anything that fails is dropped at import time rather than shipped.
import { isHttpsUrl } from '../lib/sites.js';

export { isHttpsUrl };

export const isMethodList = (v) => Array.isArray(v) && v.every((m) => typeof m === 'string' && /^[a-z0-9-]+$/.test(m));

export const isDomain = (d) => typeof d === 'string' && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d);

export const VALID = { methods: isMethodList, documentation: isHttpsUrl };
