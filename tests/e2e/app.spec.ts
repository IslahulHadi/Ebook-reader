import { test, expect, type Page, type Route } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { buildEpub, HOSTILE_BODY, SAMPLE_CHAPTERS } from '../fixtures/buildEpub';

const DICT: Record<string, unknown> = {
  run: [
    {
      word: 'run',
      phonetic: '/ɹʌn/',
      phonetics: [],
      meanings: [{ partOfSpeech: 'verb', definitions: [{ definition: 'To move swiftly on foot.', example: 'Run to the shop.' }] }],
    },
  ],
  'give up': [{ word: 'give up', meanings: [{ partOfSpeech: 'verb', definitions: [{ definition: 'To stop trying.' }] }] }],
};
const TRANSLATIONS: Record<string, string> = { run: 'berlari', 'give up': 'MENYERAH' };

interface Harness {
  external: string[];
  errors: string[];
  dictionaryStatus: number;
}

/** Mock every external service and fail on anything unexpected leaving the app. */
async function setup(page: Page): Promise<Harness> {
  const h: Harness = { external: [], errors: [], dictionaryStatus: 200 };
  page.on('console', (m) => {
    if (m.type() === 'error') h.errors.push(m.text());
  });
  page.on('pageerror', (e) => h.errors.push(String(e)));
  await page.route(/^https?:\/\/(?!localhost)/, async (route: Route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body), headers: { 'access-control-allow-origin': '*' } });
    if (url.host === 'api.dictionaryapi.dev') {
      const word = decodeURIComponent(url.pathname.split('/').pop() ?? '');
      if (h.dictionaryStatus !== 200) return json({}, h.dictionaryStatus);
      return DICT[word] ? json(DICT[word]) : json({ title: 'No Definitions Found' }, 404);
    }
    if (url.host === 'en.wiktionary.org') return h.dictionaryStatus !== 200 ? json({}, h.dictionaryStatus) : json({}, 404);
    if (url.host === 'api.mymemory.translated.net') {
      const q = url.searchParams.get('q') ?? '';
      const t = TRANSLATIONS[q] ?? `[id] ${q}`;
      return json({ responseData: { translatedText: t }, responseStatus: 200, quotaFinished: false, matches: [] });
    }
    h.external.push(url.href);
    return route.abort();
  });
  return h;
}

/** First visit shows the welcome sheet; dismiss it like a new user would. */
async function openLibrary(page: Page) {
  await page.goto('/#/');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Mulai membaca' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function importBook(page: Page, path: string) {
  await openLibrary(page);
  await page.getByTestId('import-input').setInputFiles(path);
  await expect(page.getByTestId('book-content')).toContainText('old man', { timeout: 10_000 });
}

/** Click the n-th occurrence of a word inside the book text. */
async function clickWord(page: Page, word: string, nth = 0) {
  const point = await page.evaluate(
    ([w, n]) => {
      const root = document.querySelector('[data-testid="book-content"]')!;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let seen = 0;
      for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
        const re = new RegExp(`\\b${w}\\b`, 'g');
        let m: RegExpExecArray | null;
        while ((m = re.exec(t.data))) {
          if (seen++ === n) {
            const r = document.createRange();
            r.setStart(t, m.index);
            r.setEnd(t, m.index + w.length);
            r.startContainer.parentElement!.scrollIntoView({ block: 'center' });
            const rect = r.getBoundingClientRect();
            return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
          }
        }
      }
      throw new Error(`word not found: ${w}`);
    },
    [word, nth] as const,
  );
  await page.mouse.click(point.x, point.y);
}

function highlighted(page: Page, name: string) {
  return page.evaluate((n) => {
    const set = CSS.highlights.get(n);
    if (!set) return [];
    return [...set].map((r) => {
      const range = document.createRange();
      range.setStart(r.startContainer, r.startOffset);
      range.setEnd(r.endContainer, r.endOffset);
      return range.toString();
    });
  }, name);
}

test('read a book, look up a word, learn it and review it', async ({ page }, info) => {
  const h = await setup(page);
  const file = info.outputPath('sample.epub');
  await writeFile(file, buildEpub({ title: 'Sample Book', chapters: SAMPLE_CHAPTERS }));
  await importBook(page, file);

  // Words are coloured as new before anything is saved.
  await expect.poll(() => highlighted(page, 'w-new')).toContain('station');

  await clickWord(page, 'ran');
  const panel = page.getByTestId('lookup-panel');
  await expect(page.getByTestId('lookup-surface')).toHaveText('ran');
  await expect(panel).toContainText('Kata dasar: run');
  await expect(page.getByTestId('definition')).toContainText('To move swiftly on foot.');
  await expect(page.getByTestId('meaning-input')).toHaveValue('berlari');

  await page.keyboard.press('1'); // Belajar
  await expect.poll(async () => (await highlighted(page, 'w-learning')).sort()).toEqual(['ran', 'ran', 'running']);
  expect(await highlighted(page, 'w-new')).not.toContain('running');

  // A phrase: select "gave up".
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const root = document.querySelector('[data-testid="book-content"]')!;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
      const i = t.data.indexOf('gave up');
      if (i >= 0) {
        const r = document.createRange();
        r.setStart(t, i);
        r.setEnd(t, i + 7);
        getSelection()!.removeAllRanges();
        getSelection()!.addRange(r);
        root.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        return;
      }
    }
  });
  await expect(page.getByTestId('lookup-surface')).toHaveText('gave up');
  await expect(panel).toContainText('Kata dasar: give up');
  await expect(page.getByTestId('meaning-input')).toHaveValue('menyerah');
  await page.keyboard.press('1');
  await expect.poll(() => highlighted(page, 'p-learning')).toEqual(['give up', 'gave up']);

  // Review.
  await page.goto('/#/review');
  const card = page.getByTestId('review-card');
  await expect(card).toContainText('run');
  await expect(card).toContainText('The old man ran to the station.');
  await page.keyboard.press('Space');
  await expect(card).toContainText('berlari');
  await page.keyboard.press('3');
  await expect(card).toContainText('give up');
  await page.keyboard.press('Space');
  await page.keyboard.press('4');
  await expect(page.getByText('Selesai untuk sekarang!')).toBeVisible();
  // "Good" on a new card is a 10-minute learning step: the card comes back shortly.
  await expect(page.getByText(/Kartu berikutnya sekitar 10 menit/)).toBeVisible();

  // Vocabulary list.
  await page.goto('/#/vocab');
  await expect(page.getByRole('button', { name: 'run', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'give up', exact: true })).toBeVisible();

  expect(h.external).toEqual([]);
  expect(h.errors).toEqual([]);
});

test('shows a clear message when the dictionary fails, and keeps the reading position', async ({ page }, info) => {
  const h = await setup(page);
  h.dictionaryStatus = 503;
  const long = Array.from({ length: 120 }, (_, i) => `<p>Paragraph ${i}: the old man walked along the river and thought about his life.</p>`).join('');
  const file = info.outputPath('long.epub');
  await writeFile(file, buildEpub({ title: 'Long Book', chapters: [{ id: 'c1', title: 'One', body: long }] }));
  await importBook(page, file);

  await clickWord(page, 'river', 60);
  await expect(page.getByTestId('lookup-panel')).toContainText('Layanan sedang bermasalah');

  await page.keyboard.press('Escape');
  await page.mouse.wheel(0, 1500);
  await page.waitForTimeout(900);
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(1000);
  await page.reload();
  await expect(page.getByTestId('book-content')).toContainText('Paragraph 0');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 150);
  expect(h.external).toEqual([]);
});

test('a hostile book cannot run code or reach the network', async ({ page }, info) => {
  const h = await setup(page);
  const file = info.outputPath('hostile.epub');
  await writeFile(file, buildEpub({ title: 'Hostile', chapters: [{ id: 'x', title: 'X', body: `<p>The old man.</p>${HOSTILE_BODY}` }] }));
  await importBook(page, file);
  await expect(page.getByTestId('book-content')).toContainText('Safe sentence remains.');
  await page.getByTestId('book-content').getByText('Click text').click();
  expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  expect(await page.locator('[data-testid="book-content"] script, [data-testid="book-content"] iframe, [data-testid="book-content"] [style]').count()).toBe(0);
  expect(h.external.filter((u) => u.includes('example.com'))).toEqual([]);
});

test('the production build sends a strict Content Security Policy', async ({ page }) => {
  await page.goto('/');
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toContain("script-src 'self'");
  expect(csp).toContain('https://api.anthropic.com');
  expect(csp).not.toContain('unsafe-inline');
});

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow' });
  test('works offline once installed', async ({ page, context }) => {
    await openLibrary(page);
    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return reg.active?.state;
    });
    await page.reload();
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Buku apa yang mau kamu baca?' })).toBeVisible();
    await page.goto('/#/settings');
    await expect(page.getByRole('heading', { name: 'Pengaturan' })).toBeVisible();
    await context.setOffline(false);
  });
});
