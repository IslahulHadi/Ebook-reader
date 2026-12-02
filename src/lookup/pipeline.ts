import { cacheGet, cachePut } from '../db/cache';
import { hashString } from '../text/normalize';
import { lookupDictionaryApi } from './providers/dictionaryApi';
import { lookupWiktionary } from './providers/wiktionary';
import { translateLocal } from './providers/browserTranslator';
import { translateMyMemory } from './providers/myMemory';
import { tatoebaExamples } from './providers/tatoeba';
import { worstReason, type DictEntry, type ExampleSentence, type FailReason, type Outcome, type SourceInfo, type Translation } from './types';

interface CachedDef {
  entry: DictEntry;
  source: SourceInfo;
}

async function definitionFor(word: string, signal: AbortSignal | undefined, followForm: boolean): Promise<Outcome<DictEntry>> {
  const key = `def|${word}`;
  const cached = await cacheGet<CachedDef>(key);
  if (cached?.status === 'ok') return { ok: true, data: cached.data.entry, source: cached.data.source };
  if (cached?.status === 'notFound') return { ok: false, reason: 'notFound' };

  const reasons: FailReason[] = [];
  const primary = await lookupDictionaryApi(word, signal);
  if (primary.ok) {
    await cachePut(key, { status: 'ok', data: { entry: primary.data, source: primary.source } });
    return primary;
  }
  if (primary.reason === 'aborted') return primary;
  reasons.push(primary.reason);

  const secondary = await lookupWiktionary(word, signal);
  if (secondary.ok) {
    // "ran" -> "past tense of run": show the definition of the base word instead.
    if (followForm && secondary.data.viaForm && secondary.data.viaForm !== word) {
      const base = await definitionFor(secondary.data.viaForm, signal, false);
      if (base.ok) return { ...base, data: { ...base.data, viaForm: secondary.data.viaForm } };
    }
    await cachePut(key, { status: 'ok', data: { entry: secondary.data, source: secondary.source } });
    return secondary;
  }
  if (secondary.reason === 'aborted') return secondary;
  reasons.push(secondary.reason);

  if (reasons.every((r) => r === 'notFound')) await cachePut(key, { status: 'notFound' });
  return { ok: false, reason: worstReason(reasons) };
}

/** Definition for the first candidate that has one (base form first, then the surface form). */
export async function lookupDefinition(candidates: string[], signal?: AbortSignal): Promise<Outcome<DictEntry>> {
  const reasons: FailReason[] = [];
  for (const cand of candidates.slice(0, 4)) {
    const r = await definitionFor(cand, signal, true);
    if (r.ok || r.reason === 'aborted') return r;
    reasons.push(r.reason);
    // No point trying other spellings while offline or rate-limited.
    if (r.reason !== 'notFound') break;
  }
  return { ok: false, reason: worstReason(reasons) };
}

/** English -> Indonesian: the on-device browser translator first, MyMemory second. */
export async function translate(text: string, signal: AbortSignal | undefined, email: string): Promise<Outcome<Translation>> {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return { ok: false, reason: 'notFound' };
  const key = `tr|id|${hashString(clean)}|${clean.slice(0, 40)}`;
  const cached = await cacheGet<{ t: Translation; source: SourceInfo }>(key);
  if (cached?.status === 'ok') return { ok: true, data: cached.data.t, source: cached.data.source };

  const local = await translateLocal(clean, signal);
  if (local) {
    const source = { name: 'Penerjemah bawaan browser (di perangkat)' };
    const t = { text: local, alternatives: [] };
    await cachePut(key, { status: 'ok', data: { t, source } });
    return { ok: true, data: t, source };
  }
  if (signal?.aborted) return { ok: false, reason: 'aborted' };

  const remote = await translateMyMemory(clean, signal, email);
  if (remote.ok) await cachePut(key, { status: 'ok', data: { t: remote.data, source: remote.source } });
  return remote;
}

export async function onlineExamples(query: string, forms: string[], signal?: AbortSignal): Promise<Outcome<ExampleSentence[]>> {
  // "v2": results cached by the old stemmed search (often wrongly "not found") are ignored.
  const key = `tatoeba-v2|${query.toLowerCase()}`;
  const cached = await cacheGet<ExampleSentence[]>(key);
  if (cached?.status === 'ok') return { ok: true, data: cached.data, source: { name: 'Tatoeba', url: 'https://tatoeba.org', license: 'CC BY 2.0 FR' } };
  if (cached?.status === 'notFound') return { ok: false, reason: 'notFound' };
  const r = await tatoebaExamples([query, ...forms], signal);
  if (r.ok) await cachePut(key, { status: 'ok', data: r.data });
  else if (r.reason === 'notFound') await cachePut(key, { status: 'notFound' });
  return r;
}
