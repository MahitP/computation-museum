/**
 * Renders the pictures the front page and the guide use, from the running museum:
 *
 *   npm run build && npx vite preview --port 5623 &
 *   node scripts/cutaway.mjs http://localhost:5623/museum.html
 *
 * - `public/site/building.webp` (and `-small`): the whole building with its roof off,
 *   on a transparent background, so the page supplies the colour behind it.
 * - `src/site/plan.json`: where each exhibit stands in that picture, in per cent.
 * - `public/site/exhibits/<id>.webp`: each exhibit as its visitor sees it.
 *
 * Needs `cwebp` (brew install webp) and a Chrome with a GPU. Run it again after a
 * change to the rooms or the exhibits.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { EXHIBITS } from '../src/site/catalogue.js';
import { CUTAWAY } from '../src/world/cutaway.js';

const url = process.argv[2];
if (!url) throw new Error('usage: node scripts/cutaway.mjs <museum url>');
const SIZE = { width: 3200, height: 1800 };
const tmp = mkdtempSync(join(tmpdir(), 'cutaway-'));
mkdirSync('public/site/exhibits', { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome', headless: true,
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
await page.goto(url);
await page.waitForFunction(() => window.__museum?.loop.frame > 3, null, { timeout: 60_000 });
await page.evaluate(() => window.__museum.setQualityChoice('high'));
await page.waitForTimeout(2500);
await page.addStyleTag({ content: 'body > *:not(#app), #app > *:not(canvas) { display: none !important; }' });
await page.evaluate(() => {
  const m = window.__museum;
  m.engine.renderer.setAnimationLoop(null);
  // Most of the time here is spent waiting for things to settle; draw only the last of it.
  const draw = m.engine.render.bind(m.engine);
  window.settle = async (n) => {
    for (let i = 0; i < n; i += 1) {
      m.engine.render = n - i <= 30 ? draw : () => {};
      m.loop.advance(1 / 60);
      await new Promise((r) => setTimeout(r, 0));
    }
  };
});

const webp = (from, to, ...args) => execFileSync('cwebp', ['-quiet', '-q', '82', ...args, from, '-o', to]);

// The exhibits first, while the rooms still have their roofs. One at a time: some of
// them show how long their own search took, and sharing the machine slows it.
for (const { id, demo } of EXHIBITS) {
  await page.evaluate(async ({ exhibitId, keys }) => {
    const m = window.__museum;
    const { settle } = window;
    m.interaction.release();
    await settle(90);
    m.character.placeOnFloor(m.registry.all.find((e) => e.id === exhibitId).operatePosition);
    m.cameraRig.snap();
    await settle(5);
    m.interaction.engage(m.registry.all.find((e) => e.id === exhibitId));
    await settle(90);
    for (const key of keys) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key, code: key }));
      await settle(12);
    }
    await settle(260);
  }, { exhibitId: id, keys: demo });
  const file = join(tmp, `${id}.png`);
  await page.screenshot({ path: file });
  webp(file, `public/site/exhibits/${id}.webp`, '-resize', '800', '600');
}

// Then the building, twice: the difference between a black and a white background is
// how much of each pixel is background, which is the alpha.
await page.setViewportSize(SIZE);
const plan = await page.evaluate(async ({ pose }) => {
  const m = window.__museum;
  const { camera } = m.engine;
  m.interaction.release();
  await window.settle(90);
  m.character.placeOnFloor({ x: 0, y: 0, z: 3 });
  // Long enough for the light to change over to the atrium's.
  await window.settle(240);
  m.arrival.openRoof();
  m.arrival.pose(pose);
  const out = {};
  for (const e of m.registry.all) {
    const p = camera.position.clone().set(e.position.x, e.position.y + 1.2, e.position.z).project(camera);
    out[e.id] = [Number(((p.x + 1) * 50).toFixed(2)), Number(((1 - p.y) * 50).toFixed(2))];
  }
  return out;
}, { pose: CUTAWAY });
const shot = async (white) => {
  await page.evaluate((w) => {
    const m = window.__museum;
    m.engine.scene.background.set(w ? 0xffffff : 0x000000);
    m.engine.render();
  }, white);
  return (await page.screenshot()).toString('base64');
};
const [black, white] = [await shot(false), await shot(true)];
const cut = await page.evaluate(async ([b, w, { width, height }]) => {
  const pixels = async (data) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const ctx = new OffscreenCanvas(width, height).getContext('2d');
    ctx.drawImage(img, 0, 0);
    return ctx.getImageData(0, 0, width, height);
  };
  const [pb, pw] = [await pixels(b), await pixels(w)];
  // The darkest and brightest the empty background actually came out as.
  const lo = pb.data[0];
  const span = pw.data[0] - lo;
  for (let i = 0; i < pb.data.length; i += 4) {
    const a = 1 - Math.min(1, Math.max(0, (pw.data[i] - pb.data[i]) / span));
    for (let c = 0; c < 3; c += 1) {
      pb.data[i + c] = a > 0.004 ? Math.min(255, Math.max(0, (pb.data[i + c] - lo * (1 - a)) / a)) : 0;
    }
    pb.data[i + 3] = a > 0.02 ? a * 255 : 0;
  }
  const canvas = new OffscreenCanvas(width, height);
  canvas.getContext('2d').putImageData(pb, 0, 0);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}, [black, white, SIZE]);
await browser.close();

const file = join(tmp, 'building.png');
writeFileSync(file, Buffer.from(cut, 'base64'));
webp(file, 'public/site/building.webp');
webp(file, 'public/site/building-small.webp', '-resize', '1600', '900');
rmSync(tmp, { recursive: true });
writeFileSync('src/site/plan.json', `${JSON.stringify(plan, null, 1)}\n`);
console.log(`${EXHIBITS.length} exhibits and the building`);
