import { test, expect, chromium } from '@playwright/test';
import path from 'path';

test.describe('Background Service Worker', () => {
    let context;
    let extensionId;

    test.beforeAll(async () => {
        const pathToExtension = path.resolve('dist');
        context = await chromium.launchPersistentContext('', {
            headless: false,
            args: [
                `--disable-extensions-except=${pathToExtension}`,
                `--load-extension=${pathToExtension}`,
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-gpu',
                '--disable-dev-shm-usage',
                '--disable-software-rasterizer',
            ],
        });

        // Wait for service worker
        const serviceWorkerPromise = new Promise((resolve) => {
            context.on('serviceworker', (worker) => {
                if (worker.url().includes('extension')) {
                    resolve(worker);
                }
            });
        });

        for (let i = 0; i < 30; i++) {
            const workers = context.serviceWorkers();
            const background = workers.find(sw => sw.url().includes('extension'));
            if (background) {
                extensionId = background.url().split('/')[2];
                break;
            }
            await new Promise(r => setTimeout(r, 1000));
        }

        if (!extensionId) {
            const background = await Promise.race([
                serviceWorkerPromise,
                new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 10000))
            ]).catch(() => null);

            if (background) {
                extensionId = background.url().split('/')[2];
            }
        }

        if (!extensionId) {
            throw new Error('Could not find extension service worker');
        }
    }, 120000);

    test.afterAll(async () => {
        if (context) {
            await Promise.race([
                context.close(),
                new Promise(resolve => setTimeout(resolve, 5000))
            ]);
        }
    });

    // Answers for real sites locally, so nothing here touches the network, and
    // records the icons the worker sets. The fill is sampled near the shield's
    // top, clear of the tick or cross.
    test.beforeEach(async () => {
        await context.route(/^https?:/, route => route.fulfill({ contentType: 'text/html', body: '<p>page</p>' }));
        await worker().evaluate(() => {
            globalThis.__realSetIcon ??= chrome.action.setIcon;
            globalThis.__icons = {};
            chrome.action.setIcon = (details, callback) => {
                const { data, width } = details.imageData;
                const pixel = (x, y) => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 3)];
                const [r, g, b] = pixel(16, 6);
                const fill = g > r && g > b ? 'green' : r > g && r > b ? 'red' : 'grey';
                // White where the strokes of the cross and tick pass.
                const white = (x, y) => pixel(x, y).every(v => v > 240);
                const mark = white(16, 16) ? 'cross' : white(15, 20) ? 'tick' : 'none';
                (globalThis.__icons[details.tabId] ??= []).push(`${fill} ${mark}`);
                return globalThis.__realSetIcon.call(chrome.action, details, callback);
            };
        });
    });

    test.afterEach(async () => {
        await context.unroute(/^https?:/);
    });

    const worker = () => context.serviceWorkers().find(sw => sw.url().includes(extensionId));

    const activeTabId = () => worker().evaluate(async () =>
        (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id);
    const icons = (tabId) => worker().evaluate(id => globalThis.__icons[id] ?? [], tabId);
    const lastIcon = async (tabId) => (await icons(tabId)).at(-1);

    async function openSite(url) {
        const page = await context.newPage();
        await page.goto(url);
        await page.bringToFront();
        return { page, tabId: await activeTabId() };
    }

    for (const [url, expected, why] of [
        ['https://github.com/', 'green tick', 'a listed site with 2FA'],
        ['https://www.github.com/', 'green tick', 'a www address'],
        ['https://gist.github.com/', 'green tick', 'a subdomain of a listed site'],
        ['https://archive.org/', 'red cross', 'a listed site without 2FA'],
        ['https://not-listed.example/', 'grey none', 'a site that is not listed'],
        ['https://www.camden.gov.uk/', 'grey none', 'a site under a shared suffix'],
        ['https://paypal-login.carrd.co/', 'grey none', 'a page on shared hosting'],
        ['https://github.com./', 'green tick', 'an address with a trailing dot'],
    ]) {
        test(`shows ${expected} for ${why}`, async () => {
            const { page, tabId } = await openSite(url);
            await expect.poll(() => lastIcon(tabId)).toBe(expected);
            await page.close();
        });
    }

    test('shows grey for pages that are not websites', async () => {
        const { page, tabId } = await openSite(`chrome-extension://${extensionId}/popup/index.html`);
        await expect.poll(() => lastIcon(tabId)).toBe('grey none');
        await page.close();
    });

    test('updates the icon when a tab moves to another site', async () => {
        const { page, tabId } = await openSite('https://github.com/');
        await expect.poll(() => lastIcon(tabId)).toBe('green tick');
        await page.goto('https://archive.org/');
        await expect.poll(() => lastIcon(tabId)).toBe('red cross');
        await page.close();
    });

    test('keeps a separate icon for each tab and refreshes it on switching', async () => {
        const first = await openSite('https://github.com/');
        await expect.poll(() => lastIcon(first.tabId)).toBe('green tick');
        const second = await openSite('https://archive.org/');
        await expect.poll(() => lastIcon(second.tabId)).toBe('red cross');
        expect(second.tabId).not.toBe(first.tabId);

        const before = (await icons(first.tabId)).length;
        await first.page.bringToFront();
        await expect.poll(async () => (await icons(first.tabId)).length).toBeGreaterThan(before);
        expect(await lastIcon(first.tabId)).toBe('green tick');
        expect(await lastIcon(second.tabId)).toBe('red cross');

        await first.page.close();
        await second.page.close();
    });
});
