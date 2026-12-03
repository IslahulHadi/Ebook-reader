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

test('arrow keys turn the page, then move to the next or previous part', async ({ page }, info) => {
  const h = await setup(page);
  const para = (c: string) => Array.from({ length: 80 }, (_, i) => `<p>${c} paragraph ${i}: the old man walked along the river and thought about his life.</p>`).join('');
  const file = info.outputPath('two.epub');
  await writeFile(file, buildEpub({ title: 'Two Parts', chapters: [{ id: 'c1', title: 'One', body: para('First') }, { id: 'c2', title: 'Two', body: para('Second') }] }));
  await importBook(page, file);
  const y = () => page.evaluate(() => Math.round(window.scrollY));
  const max = () => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  const content = page.getByTestId('book-content');

  // One screen at a time, keeping a little overlap.
  await page.keyboard.press('ArrowRight');
  await expect.poll(y).toBeGreaterThan(400);
  const step = await y();
  expect(step).toBeLessThan(page.viewportSize()!.height);
  await page.keyboard.press('ArrowLeft');
  await expect.poll(y).toBe(0);

  // At the end of a part, the next part opens at its start.
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight }));
  await expect.poll(async () => (await y()) >= (await max()) - 2).toBe(true);
  await page.keyboard.press('ArrowRight');
  await expect(content).toContainText('Second paragraph 0');
  await expect.poll(y).toBe(0);

  // At the start of a part, the previous part opens at its end.
  await page.keyboard.press('ArrowLeft');
  await expect(content).toContainText('First paragraph 79');
  await expect.poll(async () => (await y()) >= (await max()) - 2).toBe(true);

  // Arrows inside a text field move the cursor, not the page.
  await clickWord(page, 'river', 70);
  const before = await y();
  await page.getByTestId('meaning-input').focus();
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(400);
  expect(await y()).toBe(before);
  // The mock dictionary has no entry for "river": its 404 is expected.
  expect(h.errors.filter((e) => !e.includes("404"))).toEqual([]);
});

test('on a phone the word panel opens over the lower half and can be pulled up', async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const h = await setup(page);
  const file = info.outputPath('phone.epub');
  const long = Array.from({ length: 60 }, (_, i) => `<p>Paragraph ${i}: the old man walked along the river and thought about his life.</p>`).join('');
  await writeFile(file, buildEpub({ title: 'Phone Book', chapters: [{ id: 'c1', title: 'One', body: long }] }));
  await importBook(page, file);

  // A word low on the screen: after the tap it sits above the sheet.
  const word = await page.evaluate(() => {
    const root = document.querySelector('[data-testid="book-content"]')!;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode() as Text | null; t; t = walker.nextNode() as Text | null) {
      const i = t.data.indexOf('river');
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(t, i);
      r.setEnd(t, i + 5);
      const b = r.getBoundingClientRect();
      if (b.top > 600 && b.bottom < 780) return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    }
    throw new Error('no word low on the screen');
  });
  await page.mouse.click(word.x, word.y);
  const panel = page.getByTestId('lookup-panel');
  await expect(page.getByTestId('lookup-surface')).toHaveText('river');
  const box = async () => (await panel.boundingBox())!;
  await expect.poll(async () => Math.round((await box()).y)).toBe(406);
  const activeTop = () =>
    page.evaluate(() => {
      const r = [...CSS.highlights.get('w-active')!][0];
      const live = document.createRange();
      live.setStart(r.startContainer, r.startOffset);
      live.setEnd(r.endContainer, r.endOffset);
      return live.getBoundingClientRect().bottom;
    });
  await expect.poll(activeTop).toBeLessThan(406 - 16);

  // Tap the handle: full height, just below the toolbar. Tap again: back to half.
  await page.getByRole('button', { name: 'Besarkan panel' }).click();
  await expect.poll(async () => Math.round((await box()).y)).toBe(56);
  await page.getByRole('button', { name: 'Kecilkan panel' }).click();
  await expect.poll(async () => Math.round((await box()).y)).toBe(406);

  // Swipe the handle down: the sheet closes.
  const handle = await page.getByRole('button', { name: 'Besarkan panel' }).boundingBox();
  await page.mouse.move(handle!.x + 10, handle!.y + 2);
  await page.mouse.down();
  await page.mouse.move(handle!.x + 10, handle!.y + 60, { steps: 4 });
  await page.mouse.move(handle!.x + 10, handle!.y + 160, { steps: 4 });
  await page.mouse.up();
  await expect(panel).toHaveCount(0);
  // The mock dictionary has no entry for "river": its 404 is expected.
  expect(h.errors.filter((e) => !e.includes("404"))).toEqual([]);
});

test('on a phone a long-press selection looks up the word or the phrase', async ({ page }, info) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const h = await setup(page);
  const file = info.outputPath('touch.epub');
  await writeFile(file, buildEpub({ title: 'Touch', chapters: SAMPLE_CHAPTERS }));
  await importBook(page, file);

  // What a phone does: a touch press, then the browser selects text (no mouseup reaches the page).
  const touchSelect = (text: string) =>
    page.evaluate((t) => {
      const root = document.querySelector('[data-testid="book-content"]')!;
      root.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
        const i = n.data.indexOf(t);
        if (i < 0) continue;
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + t.length);
        getSelection()!.removeAllRanges();
        getSelection()!.addRange(r);
        return;
      }
      throw new Error(`not found: ${t}`);
    }, text);

  await touchSelect('station');
  await expect(page.getByTestId('lookup-surface')).toHaveText('station');
  await expect(page.getByTestId('lookup-panel')).toContainText('Kata');

  await touchSelect('gave up');
  await expect(page.getByTestId('lookup-surface')).toHaveText('gave up');
  await expect(page.getByTestId('lookup-panel')).toContainText('Kata dasar: give up');
  expect(h.errors.filter((e) => !e.includes('404'))).toEqual([]);
});

test('coming back to a book shows where you stopped reading', async ({ page }, info) => {
  const h = await setup(page);
  const long = Array.from({ length: 120 }, (_, i) => `<p>Paragraph ${i}: the old man walked along the river. He thought about his life for a while.</p>`).join('');
  const file = info.outputPath('resume.epub');
  await writeFile(file, buildEpub({ title: 'Resume Book', chapters: [{ id: 'c1', title: 'One', body: long }] }));
  await importBook(page, file);

  // A book opened for the first time has nothing to point out.
  await expect(page.getByTestId('resume-note')).toHaveCount(0);

  await page.mouse.wheel(0, 2500);
  await page.waitForTimeout(900);
  const stoppedAt = () =>
    page.evaluate(() => {
      const set = CSS.highlights.get('last-read');
      const r = set && [...set][0];
      if (!r) return null;
      const range = document.createRange();
      range.setStart(r.startContainer, r.startOffset);
      range.setEnd(r.endContainer, r.endOffset);
      return { text: range.toString(), top: Math.round(range.getBoundingClientRect().top) };
    });

  await page.reload();
  await expect(page.getByTestId('resume-note')).toContainText('Terakhir kamu baca di si');
  await expect(page.getByTestId('resume-note')).toContainText('Bagian 1 dari 1');
  await expect(page.getByTestId('resume-mark')).toBeVisible();
  const first = await stoppedAt();
  expect(first?.text).toMatch(/^(Paragraph \d+: the old man walked along the river\.|He thought about his life for a while\.)$/);
  // The sentence is at the top of the screen, just below the toolbar.
  expect(first!.top).toBeGreaterThanOrEqual(48);
  expect(first!.top).toBeLessThan(120);

  // Coming back again without reading on points at the same sentence: the spot does not creep back.
  await page.waitForTimeout(1200);
  await page.reload();
  await expect(page.getByTestId('resume-note')).toBeVisible();
  expect((await stoppedAt())?.text).toBe(first?.text);

  // "Oke" puts the mark away.
  await page.getByRole('button', { name: 'Oke' }).click();
  await expect(page.getByTestId('resume-note')).toHaveCount(0);
  await expect(page.getByTestId('resume-mark')).toHaveCount(0);
  expect(await stoppedAt()).toBeNull();
  expect(h.errors).toEqual([]);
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
