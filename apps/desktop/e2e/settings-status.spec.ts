import { test, expect, type Page } from '@playwright/test';
import { UI_BASE, stubHost, emptyControlState } from './host-control';

// ui-layer §6: a settings card says where it stands in its own status line, and
// the result of an action is worded against that state. The Shisa.AI card:
// signed out, the last sign-in that did not complete (#283, #284); signed in,
// the account's models and why an update applied nothing (#46); a refresh never
// outlives the sign-in it ran under (#274).

const fixtureAccount = { signedIn: true, providers: ['fixture'] };
const unreachable = { status: 'failed', sources: [{ sourceId: 'shisa', label: 'Shisa.AI', status: 'error', code: 'dns_error', message: 'getaddrinfo ENOTFOUND api.shisa.ai' }], held: null };
const updated = { status: 'complete', sources: [{ sourceId: 'shisa', label: 'Shisa.AI', status: 'activated', revision: 'r7', offeringCount: 1 }], held: null };

async function desktop(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('jouzu.ui.language', 'en');
    (window as any).isTauri = true;
    (window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    (window as any).__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
      transformCallback: () => 1, unregisterCallback: () => {},
      invoke: async (command: string) => command === 'component_versions' ? { jouzu: '0.1.18', development: true } : command.includes('version') ? '0.1.0' : 1,
    };
  });
}

async function settings(page: Page) {
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Whether the point at the centre of the button is the button itself. */
async function reachable(page: Page, name: string) {
  const box = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
  return page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.textContent ?? null, [box.x + box.width / 2, box.y + box.height / 2]);
}

test('#283: on the start page at 800x600 a failed sign-in never covers Sign in', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await desktop(page);
  await stubHost(page, { control: body => { if (body.action === 'shisa-login') throw new Error('Shisa.AI sign-in did not complete. Refresh its state before retrying.'); return { ...emptyControlState, modelReady: false }; } });
  await page.goto(UI_BASE);
  const signIn = page.getByRole('button', { name: 'Sign in to Shisa.AI', exact: true });
  await expect(signIn).toBeVisible();
  const before = await signIn.boundingBox();
  await signIn.click();
  const line = page.locator('[data-card-status="error"]');
  await expect(line).toContainText('The last sign-in did not complete');
  expect(await signIn.boundingBox()).toEqual(before);
  expect(await reachable(page, 'Sign in to Shisa.AI')).toBe('Sign in to Shisa.AI');
  await line.getByRole('button', { name: 'Details', exact: true }).click();
  await expect(line.getByText('Refresh its state before retrying')).toBeVisible();
  expect(await reachable(page, 'Sign in to Shisa.AI')).toBe('Sign in to Shisa.AI');
  await page.screenshot({ path: 'test-results/status-283-start-page.png' });
});

test('#284: after a reload an earlier failed sign-in is the card\'s last attempt, with its time, not a new failure', async ({ page }) => {
  await stubHost(page, { control: body => { if (body.action === 'shisa-login') throw new Error('Shisa.AI sign-in did not complete.'); return emptyControlState; } });
  await page.addInitScript(() => localStorage.setItem('jouzu.ui.language', 'en'));
  await page.goto(UI_BASE);
  let dialog = await settings(page);
  await dialog.getByRole('button', { name: 'Sign in to Shisa.AI', exact: true }).click();
  await expect(dialog.locator('[data-card-status="error"]')).toContainText('The last sign-in did not complete');
  await page.reload();
  dialog = await settings(page);
  const line = dialog.locator('[data-card-status="error"]');
  await expect(line.locator('span').first()).toHaveText('The last sign-in did not complete.');
  await expect(line.locator('span').nth(1)).toHaveText(/\d{1,2}:\d{2}/);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Sign in to Shisa.AI', exact: true })).toBeEnabled();
  await page.screenshot({ path: 'test-results/status-284-after-reload.png' });
});

test('#274: a refresh that failed while signed in is gone once the person signs out', async ({ page }) => {
  let account: Record<string, unknown> = fixtureAccount;
  await stubHost(page, { control: body => {
    if (body.action === 'refresh-catalogs') throw Object.assign(new Error('Models could not be refreshed.'), { catalog: unreachable });
    if (body.action === 'shisa-logout') account = { signedIn: false };
    return { ...emptyControlState, account };
  } });
  await page.addInitScript(() => localStorage.setItem('jouzu.ui.language', 'en'));
  await page.goto(UI_BASE);
  const dialog = await settings(page);
  // The launch's own refresh failed: said at the account's models.
  const line = dialog.locator('[data-card-status]').first();
  await expect(line).toContainText('Models were not updated: Shisa.AI could not be reached');
  await page.screenshot({ path: 'test-results/status-274-signed-in-refresh-failed.png' });
  await dialog.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Sign in to Shisa.AI', exact: true })).toBeVisible();
  await expect(line).toHaveAttribute('data-card-status', 'none');
  await expect(dialog.getByText('Models were not updated')).toHaveCount(0);
  await expect(dialog.getByText('Sign in to Shisa.AI again')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/status-274-signed-out.png' });
});

test('#46: Refresh models says how many models the account has and when they were updated', async ({ page }) => {
  let refreshes = 0;
  await stubHost(page, { control: body => {
    if (body.action === 'refresh-catalogs') { refreshes += 1; return { ...emptyControlState, account: fixtureAccount, catalog: updated }; }
    return { ...emptyControlState, account: fixtureAccount };
  } });
  await page.addInitScript(() => localStorage.setItem('jouzu.ui.language', 'en'));
  await page.goto(UI_BASE);
  const dialog = await settings(page);
  const line = dialog.locator('[data-card-status]').first();
  await expect(line).toHaveText(/^1 model · updated \d{1,2}:\d{2}/);
  await dialog.getByRole('button', { name: 'Refresh models', exact: true }).click();
  await expect.poll(() => refreshes).toBe(2);
  await expect(line).toHaveText(/^1 model · updated \d{1,2}:\d{2}/);
  await page.screenshot({ path: 'test-results/status-46-updated.png' });
});

test('a sign-in refreshes the models itself: no second refresh, and the line says what it found', async ({ page }) => {
  let signedIn = false;
  const actions: string[] = [];
  await stubHost(page, { control: body => {
    actions.push(body.action);
    if (body.action === 'shisa-login') { signedIn = true; return { ...emptyControlState, account: fixtureAccount, catalog: updated }; }
    return { ...emptyControlState, account: signedIn ? fixtureAccount : { signedIn: false } };
  } });
  await page.addInitScript(() => localStorage.setItem('jouzu.ui.language', 'en'));
  await page.goto(UI_BASE);
  const dialog = await settings(page);
  await dialog.getByRole('button', { name: 'Sign in to Shisa.AI', exact: true }).click();
  const line = dialog.locator('[data-card-status]').first();
  await expect(line).toHaveText(/^1 model · updated \d{1,2}:\d{2}/);
  await page.waitForTimeout(500);
  expect(actions.filter(action => action === 'refresh-catalogs')).toEqual([]);
});
