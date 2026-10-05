import { expect, test } from '@playwright/test';
import { mockChatGPT } from './chatgpt-fixture';

const PORT = process.env.AV_PORT || '4321';
const URL_ = 'http://127.0.0.1:' + PORT + '/index.html';

test.beforeEach(async ({ page }) => {
  await mockChatGPT(page);
  await page.goto(URL_);
  await page.waitForFunction(() => !!(window as any).AV?.TX?.loaded, null, { timeout: 25000 });
});

test('minimizing the docked console lets the dashboard use the returned width', async ({ page }) => {
  const before = await page.locator('#view-pulso').evaluate(el => el.getBoundingClientRect().width);
  await page.locator('#btn-min-console').click();
  await expect(page.locator('#shell')).toHaveAttribute('data-min', 'on');
  await expect.poll(() => page.locator('#view-pulso').evaluate(el => el.getBoundingClientRect().width)).toBeGreaterThan(before + 250);
  await expect(page.locator('#view-pulso')).toHaveCSS('max-width', 'none');
});

test('floating console leaves the dashboard stretched regardless of its position', async ({ page }) => {
  await page.locator('#btn-float-console').click();
  await expect(page.locator('#shell')).toHaveAttribute('data-float', 'on');
  await page.waitForFunction(() => {
    const con = document.getElementById('console');
    return !!con && getComputedStyle(con).position === 'fixed' && !con.getAnimations().some(a => a.playState === 'running');
  });

  const dragTo = async (targetX: number) => {
    const head = page.locator('#console .console__head');
    const box = (await head.boundingBox())!;
    const startX = box.x + 70, startY = box.y + box.height / 2;
    const startLeft = (await page.locator('#console').boundingBox())!.x;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + targetX - startLeft, startY, { steps: 12 });
    await page.mouse.up();
    await expect.poll(() => page.locator('#console').evaluate(el => Math.round(el.getBoundingClientRect().left))).toBe(targetX);
  };

  await expect.poll(() => page.evaluate(() => Math.abs(document.getElementById('view-pulso')!.getBoundingClientRect().right - innerWidth))).toBeLessThan(2);
  const initial = await page.locator('#view-pulso').evaluate(el => ({ left:el.getBoundingClientRect().left, width:el.getBoundingClientRect().width }));
  expect(initial.width).toBeGreaterThan(await page.evaluate(() => innerWidth * .8));
  for(const target of [100, Math.round((await page.evaluate(() => innerWidth) - (await page.locator('#console').evaluate(el => el.getBoundingClientRect().width))) / 2)]){
    await dragTo(target);
    const next = await page.locator('#view-pulso').evaluate(el => ({ left:el.getBoundingClientRect().left, width:el.getBoundingClientRect().width }));
    expect(Math.abs(next.width - initial.width)).toBeLessThan(2);
    expect(Math.abs(next.left - initial.left)).toBeLessThan(2);
  }
});

test('the narrow layout remains a drawer below 980px', async ({ page }) => {
  await page.setViewportSize({ width:980, height:900 });
  await expect(page.locator('#console')).toHaveCSS('position', 'fixed');
  await expect(page.locator('#btn-float-console')).toBeHidden();
  await expect(page.locator('#console-grip')).toBeHidden();
  await expect(page.locator('#shell')).toHaveAttribute('data-float', 'off');
});
