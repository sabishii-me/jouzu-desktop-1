import { test, expect } from '@playwright/test';
import { UI_BASE, stubHostControl, emptyControlState } from './host-control';

// A failed settings operation is worded by the interface, in its language, from
// the operation it was (ui-layer §8). What the configuration adapter wrote is the
// original text: it is kept, under Details, never shown as the message.

const adapterText = 'Models could not be refreshed.';
const runtimeText = 'getaddrinfo ENOTFOUND api.shisa.ai';

// The runtime said why (a source it could not reach): the line says that, not
// "sign in again" (#46, #274).
for (const [locale, expected] of [
  ['en', 'Models were not updated: Shisa.AI could not be reached.'],
  ['ja', 'モデルは更新されませんでした：Shisa.AI に接続できませんでした。'],
  ['zh-Hans', '模型没有更新：连不上 Shisa.AI。'],
] as const) {
  test(`a failed model refresh is worded in ${locale}`, async ({ page }) => {
    await page.addInitScript(value => localStorage.setItem('jouzu.ui.language', value), locale);
    const signedIn = { ...emptyControlState, account: { signedIn: true } };
    await stubHostControl(page, body => {
      if (body.action === 'refresh-catalogs') throw Object.assign(new Error(adapterText), { catalog: { status: 'failed', sources: [{ sourceId: 'shisa', label: 'Shisa.AI', status: 'error', code: 'dns_error', message: runtimeText }], held: null } });
      return signedIn;
    });
    await page.goto(UI_BASE);
    await page.getByRole('button', { name: { en: 'Settings', ja: '設定', 'zh-Hans': '设置' }[locale], exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: { en: 'Refresh models', ja: 'モデルを更新', 'zh-Hans': '刷新模型' }[locale], exact: true }).click();
    const line = dialog.locator('[data-card-status="error"]');
    await expect(line.locator('span').first()).toHaveText(expected);
    // When, beside it: this is the result of one refresh, not a standing alarm.
    await expect(line.locator('span').nth(1)).toHaveText(/\d{1,2}:\d{2}/);
    await expect(line.getByText(runtimeText)).toHaveCount(0);
    await line.getByRole('button', { name: { en: 'Details', ja: '詳細', 'zh-Hans': '详情' }[locale], exact: true }).click();
    await expect(line.getByText(runtimeText, { exact: false })).toBeVisible();
    await expect(dialog.getByRole('alert')).toHaveCount(0);
  });
}
