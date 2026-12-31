// 开源替换前后页面截图对比：node scripts/open-source-shot.mjs <base-url> <out-dir> <label>
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const base = process.argv[2] || 'http://localhost:4174/';
const outDir = process.argv[3] || 'audit/screenshots/after';
const label = process.argv[4] || 'after';
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const page = await browser.newPage({ viewport: { width: 1536, height: 1024 }, deviceScaleFactor: 1 });
const consoleErrors = [];
const failedRequests = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(String(e)));
page.on('requestfailed', (r) => failedRequests.push(`${r.url()} :: ${r.failure()?.errorText}`));

await page.goto(base, { waitUntil: 'load' });
await page.locator('.app').waitFor();
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(1200);

const shots = [];
for (const [route, name] of [['today', 'today'], ['bank', 'bank'], ['me', 'me']]) {
  const nav = page.locator(`[data-nav="${route}"]`);
  if (await nav.count()) {
    await nav.click();
    await page.waitForTimeout(route === 'bank' ? 1800 : 1000);
  }
  await page.evaluate(() => Promise.all(Array.from(document.images).filter((i) => !i.complete).map((i) => new Promise((res) => { i.onload = res; i.onerror = res; }))));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
  const info = await page.evaluate(() => {
    const app = document.querySelector('.app');
    const body = document.body;
    const cs = getComputedStyle(body);
    const appCs = app ? getComputedStyle(app) : null;
    const navMode = document.querySelector('.sidenav-mode')?.textContent || '';
    const brokenImgs = Array.from(document.images).filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.currentSrc || i.src);
    return {
      route: app?.getAttribute('data-route') || '',
      bodyFont: cs.fontFamily,
      appFont: appCs?.fontFamily || '',
      navMode,
      interLoaded: document.fonts.check('400 16px "Inter Variable"'),
      notoLoaded: document.fonts.check('400 16px "Noto Sans SC"'),
      fontFaces: Array.from(document.fonts).filter((f) => f.status === 'loaded').map((f) => `${f.family} ${f.weight} ${f.status}`).sort(),
      brokenImgs,
      mainTextLength: (document.querySelector('.main')?.textContent || '').trim().length,
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
    };
  });
  const path = join(outDir, `${label}-${name}.png`);
  await page.screenshot({ path, fullPage: false });
  shots.push({ name, path, ...info });
  console.log(label, name, JSON.stringify({ route: info.route, interLoaded: info.interLoaded, notoLoaded: info.notoLoaded, brokenImgs: info.brokenImgs.length, scrollW: info.scrollW, clientW: info.clientW }));
}

const resourceFonts = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name).filter((n) => /\.(woff2?|ttf|otf)(\?|$)/i.test(n)));
const summary = { label, base, capturedAt: new Date().toISOString(), shots, resourceFonts, consoleErrors, failedRequests };
writeFileSync(join(outDir, `${label}-report.json`), JSON.stringify(summary, null, 2) + '\n');
console.log('CONSOLE_ERRORS', consoleErrors.length, 'FAILED_REQUESTS', failedRequests.length);
for (const e of consoleErrors) console.log('  ERR', e);
for (const e of failedRequests) console.log('  REQFAIL', e);
await browser.close();
