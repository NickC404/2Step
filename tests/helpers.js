// Opens the popup as if the given address were the active tab. The popup is
// opened in a tab of its own here, so without this it would look itself up.
export async function openPopupOn(context, extensionId, url) {
    const page = await context.newPage();
    await page.addInitScript((tabUrl) => {
        if (globalThis.chrome?.tabs) chrome.tabs.query = async () => [{ url: tabUrl }];
    }, url);
    await page.goto(`chrome-extension://${extensionId}/popup/index.html`);
    const panel = page.frameLocator('#sandbox-frame').locator('#tabpanel-currentSite');
    return { page, panel };
}
