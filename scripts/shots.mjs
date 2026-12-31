// G1 截图脚本：用本机 Microsoft Edge（playwright-core，无外网下载）跑评审工作台，逐画布截关键屏。
// 用法：先 `npm run preview`（http://localhost:4173），再 `npm run shots`。
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'screenshots');
const BASE = process.env.SHOT_BASE || 'http://localhost:4173/';
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

mkdirSync(OUT, { recursive: true });

/** 每张图：画布 + 屏幕 + 深色/异常开关 */
const SHOTS = [
  { name: '01-桌面1440x900-工作台全貌-今日', canvas: '电脑', screen: 'today', full: true },
  { name: '02-桌面1440x900-识别确认', canvas: '电脑', screen: 'review-confirm' },
  { name: '03-桌面1440x900-确认卡点', canvas: '电脑', screen: 'diagnose' },
  { name: '04-桌面1440x900-同类题推荐', canvas: '电脑', screen: 'variants' },
  { name: '05-桌面1440x900-练习', canvas: '电脑', screen: 'practice' },
  { name: '06-桌面1440x900-反馈与自评', canvas: '电脑', screen: 'feedback' },
  { name: '07-桌面1440x900-小结', canvas: '电脑', screen: 'summary' },
  { name: '08-桌面1440x900-错题本详情', canvas: '电脑', screen: 'mistake-detail' },
  { name: '09-桌面1440x900-掌握度', canvas: '电脑', screen: 'mastery' },
  { name: '10-桌面1440x900-我的与模拟BYOK', canvas: '电脑', screen: 'me' },
  { name: '11-桌面1440x900-E01校验失败', canvas: '电脑', screen: 'e01' },
  { name: '12-平板横1280x800-确认卡点', canvas: '平板横', screen: 'diagnose' },
  { name: '13-平板横1280x800-练习', canvas: '平板横', screen: 'practice' },
  { name: '14-平板竖800x1280-今日', canvas: '平板竖', screen: 'today' },
  { name: '15-平板竖800x1280-同类题推荐', canvas: '平板竖', screen: 'variants' },
  { name: '16-手机竖390x844-今日', canvas: '手机竖', screen: 'today' },
  { name: '17-手机竖390x844-确认卡点', canvas: '手机竖', screen: 'diagnose' },
  { name: '18-手机竖390x844-错题本', canvas: '手机竖', screen: 'mistakes' },
  { name: '19-手机竖390x844-练习', canvas: '手机竖', screen: 'practice' },
  { name: '20-手机竖390x844-我的与BYOK', canvas: '手机竖', screen: 'me' },
  { name: '21-手机竖390x844-空状态E03', canvas: '手机竖', screen: 'empty' },
  { name: '22-手机横844x390-练习', canvas: '手机横', screen: 'practice' },
  { name: '23-手机横844x390-反馈', canvas: '手机横', screen: 'feedback' },
  { name: '24-桌面1440x900-深色-今日', canvas: '电脑', screen: 'today', dark: true, reset: true },
  { name: '25-桌面1440x900-深色-反馈与自评', canvas: '电脑', screen: 'feedback', dark: true },
  { name: '26-桌面1440x900-深色-错题详情', canvas: '电脑', screen: 'mistake-detail', dark: true },
];

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const page = await browser.newPage({ viewport: { width: 1560, height: 1040 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
page.on('pageerror', (e) => errors.push(String(e)));

await page.goto(BASE, { waitUntil: 'load' });
await page.locator('.wb-frame').waitFor();
const frame = page.frameLocator('.wb-frame');
await frame.locator('.app').waitFor();
await page.waitForTimeout(600);

let lastCanvas = '';
let lastScreen = '';
let lastDark = false;
let lastEmpty = false;

for (const s of SHOTS) {
  const wantEmpty = s.screen === 'empty';
  if (s.canvas !== lastCanvas) {
    await page.locator('.wb-seg-btn', { hasText: s.canvas }).first().click();
    lastCanvas = s.canvas;
    await page.waitForTimeout(250);
  }
  if (s.reset) {
    await page.getByRole('button', { name: /重置演示数据/ }).click();
    await page.waitForTimeout(600);
    lastDark = false;
    lastScreen = 'today';
    lastEmpty = false;
  }
  // 深色开关
  if (Boolean(s.dark) !== lastDark) {
    await page.locator('.wb-toggle', { hasText: '深色预览' }).locator('.switch').click();
    lastDark = Boolean(s.dark);
    await page.waitForTimeout(350);
  }
  if (wantEmpty !== lastEmpty || s.screen !== lastScreen) {
    await page.locator('.wb-select').selectOption(s.screen);
    if (wantEmpty !== lastEmpty) {
      lastEmpty = wantEmpty;
      await frame.locator('.app').waitFor();
      await page.waitForTimeout(700);
    }
    lastScreen = s.screen;
    await page.waitForTimeout(650);
  }
  // 让 iframe 滚动到顶
  await frame.locator('.main').first().evaluate((el) => el.scrollTo(0, 0)).catch(() => {});
  if (s.full) {
    await page.screenshot({ path: join(OUT, `${s.name}.png`), fullPage: true });
  } else {
    await page.locator('.wb-frame-wrap').screenshot({ path: join(OUT, `${s.name}.png`) });
  }
  console.log('shot:', s.name);
}

const foot = await page.locator('.wb-foot').innerText();
console.log('FOOT:', foot.replace(/\s+/g, ' '));
console.log('CONSOLE_ERRORS:', errors.length);
for (const e of errors) console.log('  -', e);

await browser.close();