/**
 * Photographs the front page for `public/site/card.jpg`, the picture a shared link shows.
 *
 *   npm run build && npx vite preview --port 5623 &
 *   node scripts/card.mjs http://localhost:5623/
 *
 * Run it again after the front page or the building changes.
 */
import { chromium } from '@playwright/test';

const url = process.argv[2];
if (!url) throw new Error('usage: node scripts/card.mjs <front page url>');
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.goto(url, { waitUntil: 'networkidle' });
await page.addStyleTag({ content: `
  .hero { min-height: 630px !important; height: 630px; } .hero nav, .hero-say, .pins, main, footer { display: none !important; }
  .hero::after { content: 'By Mahit Pulavarthi'; position: absolute; right: 52px; bottom: 44px; font-size: 34px; letter-spacing: -0.03em; }` });
await page.screenshot({ path: 'public/site/card.jpg', type: 'jpeg', quality: 86 });
await browser.close();
