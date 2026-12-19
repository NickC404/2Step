// Assembles dist/ from a named list, so a stray file in one of these folders
// can never end up in the published package.
import { cpSync, mkdirSync, rmSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const FILES = [
    'manifest.json',
    'THIRD-PARTY-NOTICES.txt',
    'background.js',
    'lib/sites.js',
    '2fa.directory/sites.json',
    'icons/icon16.png',
    'icons/icon32.png',
    'icons/icon48.png',
    'icons/icon128.png',
    'popup/index.html',
    'popup/wrapper.css',
    'popup/wrapper.js',
    'popup/ui.html',
    'popup/ui-logic.js',
    'popup/style.css',
];

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');

rmSync(dist, { recursive: true, force: true });
for (const file of FILES) {
    mkdirSync(dirname(join(dist, file)), { recursive: true });
    cpSync(join(root, file), join(dist, file));
}
console.log(`Copied ${FILES.length} files to dist/`);
