// Run against a production preview with Chrome installed. Uses a touch viewport,
// not a physical phone. Pass a URL and optional CSS viewport width/height.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const [url = 'http://127.0.0.1:4173/', w = '360', h = '708'] = process.argv.slice(2);
const width = Number(w);
const height = Number(h);
const out = `test-results/mobile-${width}x${height}`;
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({
    viewport: { width, height }, deviceScaleFactor: 2.5, isMobile: true, hasTouch: true,
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  page.setDefaultTimeout(9000);
  const cdp = await page.context().newCDPSession(page);
  await page.addInitScript(() => {
    const audit = window.audit = { earlyExit: false, sizes: [], lost: false, readyAt: 0 };
    document.addEventListener('webglcontextlost', () => { audit.lost = true; }, true);
    function tick() {
      const curtain = document.querySelector('[role=status][aria-label*="Загрузка"]');
      const canvas = document.querySelector('#kedr-webgl-canvas canvas');
      if (canvas && !window.__kedrSceneReady && (!curtain || +getComputedStyle(curtain).opacity < 1)) {
        audit.earlyExit = true;
      }
      if (canvas && window.__kedrSceneReady) {
        audit.readyAt ||= Math.round(performance.now());
        const size = [canvas.width, canvas.height];
        if (String(audit.sizes.at(-1)) !== String(size)) audit.sizes.push(size);
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
  const shot = (name) => page.screenshot({ path: `${out}/${name}.png`, scale: 'css' });
  const tap = (label) => page.getByRole('button', { name: label }).first().tap();
  const settle = (ms = 650) => page.waitForTimeout(ms);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__kedrSceneReady, null, { timeout: 60000 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await settle(950);
  await shot('street');
  await tap(/Акация/);
  await settle(2300);
  await shot('front');

  // Drag the actual canvas, then check for black frames during the gesture.
  const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: x == null ? [] : [{ x, y: Math.round(height * 0.46) }],
  });
  await touch('touchStart', width * 0.86);
  for (let i = 1; i <= 20; i++) {
    await touch('touchMove', width * (0.86 - i * 0.036));
    if (i % 5 !== 0) continue;
    const frame = await page.screenshot({
      clip: { x: 8, y: Math.floor(height * 0.32), width: width - 16, height: Math.floor(height * 0.24) },
      scale: 'css',
    });
    const lit = await page.evaluate(async (data) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + data;
      await img.decode();
      const c = document.createElement('canvas').getContext('2d');
      c.drawImage(img, 0, 0, 32, 16);
      return c.getImageData(0, 0, 32, 16).data.some((v, idx) => idx % 4 !== 3 && v > 50);
    }, frame.toString('base64'));
    assert(lit, 'Black WebGL frame during rotation');
  }
  await touch('touchEnd');
  await settle(1000);
  await shot('rotated');
  const audit = await page.evaluate(() => window.audit);
  console.log({ width, height, ...audit });
  assert(!audit.earlyExit && !audit.lost && audit.readyAt > 0);
  assert.equal(audit.sizes.length, 1, 'Buffer resized during orbit');
  assert(audit.sizes[0][0] >= width * 1.75);
  await tap(/^План(ировка)?$/);
  await settle(2200);
  await page.touchscreen.tap(Math.round(width * 0.23), Math.round(height * 0.42));
  await settle();
  await shot('plan');
  await tap(/Паспорт/);
  await settle();
  const modal = page.getByRole('dialog');
  await modal.waitFor();
  const overflow = await modal.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return Math.max(-rect.left, rect.right - innerWidth, el.scrollWidth - el.clientWidth);
  });
  await shot('passport');
  await modal.getByText(/Конструкция стен/i).first().scrollIntoViewIfNeeded();
  await shot('wall');
  assert(overflow <= 1, `Passport overflow by ${overflow}px`);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
