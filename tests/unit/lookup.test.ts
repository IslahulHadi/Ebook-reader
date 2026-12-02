import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../src/db/schema';
import { getJson, resetPauses } from '../../src/lookup/http';
import { parseDictionaryApi } from '../../src/lookup/providers/dictionaryApi';
import { parseWiktionary } from '../../src/lookup/providers/wiktionary';
import { chunkForMyMemory, cleanTranslation, parseMyMemory } from '../../src/lookup/providers/myMemory';
import { parseTatoeba, tatoebaQuery } from '../../src/lookup/providers/tatoeba';
import { lookupDefinition, translate } from '../../src/lookup/pipeline';
import { failMessage, worstReason } from '../../src/lookup/types';

const DICT_RUN = [
  {
    word: 'run',
    phonetics: [{ text: '/ɹʌn/', audio: 'https://api.dictionaryapi.dev/media/pronunciations/en/run-us.mp3' }, { audio: 'https://evil.example/x.mp3' }],
    meanings: [
      { partOfSpeech: 'verb', definitions: [{ definition: 'To move swiftly on foot.', example: 'Run to the shop.' }] },
      { partOfSpeech: 'noun', definitions: [{ definition: 'An act of running.' }] },
    ],
  },
];

const WIKI_RAN = {
  en: [{ partOfSpeech: 'Verb', language: 'English', definitions: [{ definition: '<span>simple past</span> of <i><a href="/wiki/run">run</a></i>' }] }],
};

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

beforeEach(async () => {
  resetPauses();
  await db.lookupCache.clear();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('parsers', () => {
  it('reads dictionaryapi.dev and keeps only its own audio host', () => {
    const e = parseDictionaryApi(DICT_RUN)!;
    expect(e.phonetic).toBe('/ɹʌn/');
    expect(e.audioUrl).toBe('https://api.dictionaryapi.dev/media/pronunciations/en/run-us.mp3');
    expect(e.meanings.map((m) => m.partOfSpeech)).toEqual(['verb', 'noun']);
    expect(e.meanings[0].senses[0].example).toBe('Run to the shop.');
    expect(parseDictionaryApi({ title: 'No Definitions Found' })).toBeNull();
  });

  it('reads Wiktionary HTML as text and detects "form of"', () => {
    const e = parseWiktionary(WIKI_RAN)!;
    expect(e.meanings[0].senses[0].definition).toBe('simple past of run');
    expect(e.viaForm).toBe('run');
    expect(parseWiktionary({ other: [] })).toBeNull();
  });

  it('cleans MyMemory capitals, entities and duplicate matches', () => {
    expect(cleanTranslation('MENYERAH', 'give up')).toBe('menyerah');
    expect(cleanTranslation('MENYERAH', 'Give up.')).toBe('Menyerah');
    expect(cleanTranslation('dia &#39;pergi&#39;', 'she left')).toBe("dia 'pergi'");
    const p = parseMyMemory(
      {
        responseData: { translatedText: 'MENYERAH' },
        responseStatus: 200,
        quotaFinished: false,
        matches: [
          { translation: 'MENYERAH', quality: '74' },
          { translation: 'Menyerah.', quality: '80' },
          { translation: 'berhenti', quality: '70' },
          { translation: 'bad', quality: '10' },
        ],
      },
      'give up',
    );
    expect(p).toEqual({ ok: true, data: { text: 'menyerah', alternatives: ['berhenti'] } });
  });

  it('detects the MyMemory quota even with HTTP 200', () => {
    expect(parseMyMemory({ responseData: { translatedText: 'x' }, responseStatus: 200, quotaFinished: true, matches: [] }, 'x')).toEqual({ ok: false, reason: 'quota' });
    expect(
      parseMyMemory({ responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY.' }, responseStatus: 429, matches: [] }, 'x'),
    ).toEqual({ ok: false, reason: 'quota' });
  });

  it('chunks long text under the 500-byte limit', () => {
    const long = Array.from({ length: 30 }, (_, i) => `This is sentence number ${i} in a fairly long paragraph.`).join(' ');
    const chunks = chunkForMyMemory(long);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => new TextEncoder().encode(c).length <= 480)).toBe(true);
    expect(chunks.join(' ')).toBe(long);
  });

  it('keeps Tatoeba sentences that contain the term', () => {
    const list = parseTatoeba(
      {
        data: [
          { id: 1, text: 'Give up.', license: 'CC BY 2.0 FR' },
          { id: 2, text: 'Never give up on your dreams.', license: 'CC BY 2.0 FR' },
          { id: 3, text: 'She gave up smoking last year.', license: null },
          { id: 4, text: 'This sentence has no match at all.', license: null },
        ],
      },
      ['give up', 'gave up'],
    );
    expect(list.map((s) => s.en)).toEqual(['Never give up on your dreams.', 'She gave up smoking last year.']);
  });

  it('asks Tatoeba for the exact word forms, not stemmed matches', () => {
    expect(tatoebaQuery(['impression', 'Impression', 'impressions'])).toBe('=impression | =impressions');
    expect(tatoebaQuery(['give up', 'gave up'])).toBe('"give up" | "gave up"');
    expect(tatoebaQuery(['well-known', "don't"])).toBe('"well-known" | "don\'t"');
    // Search operators in a form cannot change the query.
    expect(tatoebaQuery(['run" | =x', '', '  '])).toBe('"run x"');
  });
});

describe('http', () => {
  it('maps status codes and pauses a provider after 429', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({}, 429, { 'Retry-After': '120' })).mockResolvedValue(jsonResponse([]));
    vi.stubGlobal('fetch', fetchMock);
    expect(await getJson('p', 'https://x.test/a')).toEqual({ ok: false, reason: 'rateLimited' });
    expect(await getJson('p', 'https://x.test/a')).toEqual({ ok: false, reason: 'rateLimited' });
    expect(fetchMock).toHaveBeenCalledTimes(1); // the second call never left
  });

  it('reports offline, timeouts and server errors', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    expect(await getJson('q', 'https://x.test')).toEqual({ ok: false, reason: 'offline' });
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('oops', { status: 503 })));
    expect(await getJson('q', 'https://x.test')).toEqual({ ok: false, reason: 'server' });
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('t', 'AbortError'))))),
    );
    expect(await getJson('q', 'https://x.test', undefined, 20)).toEqual({ ok: false, reason: 'timeout' });
  });

  it('every failure has an Indonesian message', () => {
    expect(failMessage('quota')).toMatch(/Kuota/);
    expect(worstReason(['notFound', 'offline'])).toBe('offline');
  });
});

describe('pipeline', () => {
  it('follows "simple past of run" to the base word and caches the result', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('dictionaryapi.dev') && url.endsWith('/ran')) return jsonResponse({ title: 'No Definitions Found' }, 404);
      if (url.includes('wiktionary') && url.endsWith('/ran')) return jsonResponse(WIKI_RAN);
      if (url.includes('dictionaryapi.dev') && url.endsWith('/run')) return jsonResponse(DICT_RUN);
      return jsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const r = await lookupDefinition(['ran']);
    expect(r.ok && r.data.meanings[0].senses[0].definition).toBe('To move swiftly on foot.');
    expect(r.ok && r.data.viaForm).toBe('run');
    const calls = fetchMock.mock.calls.length;
    const again = await lookupDefinition(['run']);
    expect(again.ok).toBe(true);
    expect(fetchMock.mock.calls.length).toBe(calls); // served from cache
  });

  it('caches "not found" but never errors', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, 404));
    vi.stubGlobal('fetch', fetchMock);
    expect(await lookupDefinition(['qwzx'])).toEqual({ ok: false, reason: 'notFound' });
    const n = fetchMock.mock.calls.length;
    await lookupDefinition(['qwzx']);
    expect(fetchMock.mock.calls.length).toBe(n);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 500 })));
    expect(await lookupDefinition(['other'])).toMatchObject({ ok: false, reason: 'server' });
    expect(await db.lookupCache.get('def|other')).toBeUndefined();
  });

  it('translates with MyMemory when no on-device translator exists, and caches', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ responseData: { translatedText: 'menyerah' }, responseStatus: 200, quotaFinished: false, matches: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const r = await translate('give up', undefined, '');
    expect(r).toMatchObject({ ok: true, data: { text: 'menyerah' }, source: { name: 'MyMemory' } });
    expect(String(fetchMock.mock.calls[0][0])).toContain('langpair=en%7Cid');
    await translate('give up', undefined, '');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to MyMemory when the browser translator never answers', async () => {
    vi.stubGlobal('Translator', { availability: () => new Promise(() => {}), create: () => new Promise(() => {}) });
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ responseData: { translatedText: 'daun' }, responseStatus: 200, quotaFinished: false, matches: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const started = Date.now();
    const r = await translate('leaf', undefined, '');
    expect(r).toMatchObject({ ok: true, data: { text: 'daun' } });
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('uses the on-device translator first when it is ready', async () => {
    vi.resetModules();
    const { translate } = await import('../../src/lookup/pipeline');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('Translator', {
      availability: async () => 'available',
      create: async () => ({ translate: async () => 'dia menyerah', destroy() {} }),
    });
    const r = await translate('She gave up.', undefined, '');
    expect(r).toMatchObject({ ok: true, data: { text: 'dia menyerah' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
