/** Chrome / Edge on-device Translator API: free, offline after download, no quota. */

export type LocalTranslatorStatus = 'unsupported' | 'unavailable' | 'downloadable' | 'downloading' | 'available';

const PAIR = { sourceLanguage: 'en', targetLanguage: 'id' };
const STATUS_TIMEOUT = 1500;
const TRANSLATE_TIMEOUT = 8000;

let instance: Promise<BuiltInTranslator> | null = null;
let statusCache: Promise<LocalTranslatorStatus> | null = null;

function api(): TranslatorStatic | null {
  return typeof Translator !== 'undefined' && Translator ? Translator : null;
}

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
}

/**
 * Some browsers expose the API but never answer `availability()`; after a short wait it counts as unavailable.
 * The answer is remembered for the session, except while a download may still change it.
 */
export function localTranslatorStatus(): Promise<LocalTranslatorStatus> {
  const t = api();
  if (!t) return Promise.resolve('unsupported');
  statusCache ??= withTimeout(
    t.availability(PAIR).catch(() => 'unavailable' as const),
    STATUS_TIMEOUT,
    'unavailable' as LocalTranslatorStatus,
  ).then((s) => {
    if (s === 'downloadable' || s === 'downloading') statusCache = null;
    return s;
  });
  return statusCache;
}

/**
 * Create the translator. When the language model still has to be downloaded,
 * this must be called from a user action (a button click).
 */
export function prepareLocalTranslator(onProgress?: (fraction: number) => void): Promise<BuiltInTranslator> {
  const t = api();
  if (!t) return Promise.reject(new Error('unsupported'));
  instance ??= t
    .create({
      ...PAIR,
      monitor(m) {
        m.addEventListener('downloadprogress', (e) => onProgress?.((e as ProgressEvent).loaded));
      },
    })
    .then((tr) => {
      statusCache = Promise.resolve('available');
      return tr;
    })
    .catch((e: unknown) => {
      instance = null;
      statusCache = null;
      throw e;
    });
  return instance;
}

/** Translate if the on-device model is ready; otherwise null (the caller falls back to MyMemory). */
export async function translateLocal(text: string, signal?: AbortSignal): Promise<string | null> {
  if (!instance && (await localTranslatorStatus()) !== 'available') return null;
  try {
    const tr = await withTimeout(prepareLocalTranslator(), TRANSLATE_TIMEOUT, null);
    if (!tr) return null;
    const out = await withTimeout(tr.translate(text, { signal }), TRANSLATE_TIMEOUT, null);
    return out?.trim() || null;
  } catch {
    return null;
  }
}
