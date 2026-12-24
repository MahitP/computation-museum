import { test, expect } from '@playwright/test';

/** The public pages, and the ways from them into the museum. */

const noErrors = (page) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
};
const booted = (page) => page.waitForFunction(() => window.__museum && !document.getElementById('loader'), null, { timeout: 60_000 });

test('the front page plays, asks nobody else for anything, and links to sixteen exhibits', async ({ page, baseURL }) => {
  const errors = noErrors(page);
  const elsewhere = [];
  page.on('request', (r) => { if (!r.url().startsWith(baseURL) && !r.url().startsWith('data:')) elsewhere.push(r.url()); });
  await page.goto('/');
  await expect(page.locator('h1')).toHaveText('The Computation Museum');
  await expect(page.locator('.work')).toHaveCount(16);

  await page.locator('#read').scrollIntoViewIfNeeded();
  await page.getByLabel('Arithmetic to read').fill('(2 + 3) * 4');
  await expect(page.locator('.expr-answer')).toHaveText('= 20');

  await page.locator('[data-play=tic-tac-toe]').scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'top left, empty' }).click();
  await expect(page.locator('[data-play=tic-tac-toe] [role=status]')).toContainText('positions before that move');

  expect(elsewhere).toEqual([]);
  expect(errors).toEqual([]);
});

test('on a phone nothing overflows, and the building is offered', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL });
  const page = await context.newPage();
  for (const path of ['/', '/exhibit.html?game-2048', '/exhibit.html?structure-race']) {
    await page.goto(path);
    await page.locator('h1').waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
    await expect(page.locator('a[href^="museum.html"]:visible').first()).toBeVisible();
  }
  await context.close();
});

test('the front page enters through the roof, and any key ends the shot standing in the atrium', async ({ page }) => {
  const errors = noErrors(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Enter the museum' }).first().click();
  await page.waitForFunction(() => window.__museum?.arrival.active, null, { timeout: 60_000 });
  expect(new URL(page.url()).hash).toBe('');
  await page.keyboard.press('w');
  const after = await page.evaluate(() => ({
    active: window.__museum.arrival.active,
    fov: window.__museum.engine.camera.fov,
    ceilings: (() => { let hidden = 0; window.__museum.engine.scene.traverse((n) => { if (n.name === 'roomCeiling' && !n.visible) hidden += 1; }); return hidden; })(),
  }));
  expect(after).toEqual({ active: false, fov: 58, ceilings: 0 });
  await expect(page.locator('#hint')).toBeVisible();
  expect(errors).toEqual([]);
});

test('an exhibit link starts beside that exhibit, and the map goes to another', async ({ page }) => {
  await page.goto('/museum.html#spell-checker');
  await booted(page);
  const near = () => page.evaluate(() => window.__museum.interaction.candidate?.id ?? null);
  await expect.poll(near).toBe('spell-checker');

  await page.keyboard.press('g');
  await expect(page.locator('#guide')).toBeVisible();
  await page.locator('.guide-list').getByRole('button', { name: 'Tic-Tac-Toe' }).click();
  await expect(page.locator('#guide')).toBeHidden();
  await expect.poll(near).toBe('tic-tac-toe');

  // Escape closes the map and nothing else.
  await page.keyboard.press('g');
  await page.keyboard.press('Escape');
  await expect(page.locator('#guide')).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__museum.input.focus)).toBe('world');
  expect(await page.evaluate(() => window.__museum.pauseMenu.isOpen)).toBe(false);
});

test('the tour operates each stop, moves on with Enter, and Escape leaves it', async ({ page }) => {
  const errors = noErrors(page);
  await page.goto('/museum.html');
  await booted(page);
  await page.getByRole('button', { name: 'Map' }).click();
  await page.getByRole('button', { name: 'Take the two-minute tour' }).click();
  const engaged = () => page.evaluate(() => window.__museum.interaction.engaged?.id ?? null);
  const card = page.locator('#tour');
  await expect(card).toContainText('The Expression Parser');
  await expect.poll(engaged).toBe('expression-parser');
  const aspect = await page.evaluate(() => window.__museum.engine.camera.aspect);
  expect(aspect).toBeCloseTo(page.viewportSize().width / page.viewportSize().height, 2);

  await page.keyboard.press('Enter');
  await expect(card).toContainText('The Maze Explorer');
  await expect.poll(engaged).toBe('maze-explorer');

  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__museum.interaction.state)).toBe('free');
  expect(await page.evaluate(() => window.__museum.engine.camera.view?.enabled ?? false)).toBe(false);
  expect(errors).toEqual([]);
});
