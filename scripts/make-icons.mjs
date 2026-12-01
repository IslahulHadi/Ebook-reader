// Renders public/favicon.svg to the PNG icons the web app manifest needs.
// Run: node scripts/make-icons.mjs   (uses the installed Chrome through Playwright)
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const pub = new URL('../public/', import.meta.url);
const svg = await readFile(new URL('favicon.svg', pub), 'utf8');
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();

async function render(size, padding, file) {
  const inner = size - padding * 2;
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<html><body style="margin:0;background:#111111;display:grid;place-items:center;width:${size}px;height:${size}px">` +
      `<div style="width:${inner}px;height:${inner}px">${svg.replace('<svg ', `<svg width="${inner}" height="${inner}" `)}</div></body></html>`,
  );
  await page.screenshot({ path: fileURLToPath(new URL(file, pub)), omitBackground: false });
}

await render(192, 0, 'icon-192.png');
await render(512, 0, 'icon-512.png');
await render(512, 64, 'icon-512-maskable.png');
await render(180, 0, 'apple-touch-icon.png');
await browser.close();
console.log('Icons written to public/');
