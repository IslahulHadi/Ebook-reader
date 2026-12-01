import { z } from 'zod';
import { decodeEntities, getJson, pauseUntilTomorrow } from '../http';
import type { Outcome, Translation } from '../types';
import { sentenceSpans } from '../../text/sentences';

const SOURCE = { name: 'MyMemory', url: 'https://mymemory.translated.net' };
const MAX_BYTES = 480;

const schema = z.looseObject({
  responseData: z.looseObject({ translatedText: z.string().nullable().catch(null) }).nullable().catch(null),
  responseStatus: z.union([z.number(), z.string()]).catch(0),
  responseDetails: z.string().nullable().catch(null),
  quotaFinished: z.boolean().nullable().catch(null),
  matches: z
    .array(z.looseObject({ translation: z.string().catch(''), quality: z.union([z.string(), z.number()]).catch(0) }))
    .catch([]),
});

function isAllCaps(s: string): boolean {
  return /\p{L}/u.test(s) && s === s.toUpperCase();
}

/** MyMemory often returns memory matches in capitals ("MENYERAH") and with HTML entities. */
export function cleanTranslation(text: string, source: string): string {
  let t = decodeEntities(text).replace(/\s+/g, ' ').trim();
  if (isAllCaps(t) && !isAllCaps(source)) {
    t = t.toLowerCase();
    if (/^\p{Lu}/u.test(source.trim())) t = t.charAt(0).toUpperCase() + t.slice(1);
  }
  return t;
}

export type MyMemoryParse = { ok: true; data: Translation } | { ok: false; reason: 'quota' | 'badResponse' | 'notFound' };

export function parseMyMemory(json: unknown, source: string): MyMemoryParse {
  const parsed = schema.safeParse(json);
  if (!parsed.success) return { ok: false, reason: 'badResponse' };
  const d = parsed.data;
  const main = d.responseData?.translatedText ?? '';
  if (d.quotaFinished || /MYMEMORY WARNING|QUOTA/i.test(main) || /quota/i.test(d.responseDetails ?? '') || Number(d.responseStatus) === 429) {
    return { ok: false, reason: 'quota' };
  }
  if (Number(d.responseStatus) !== 200) return { ok: false, reason: 'badResponse' };
  const text = cleanTranslation(main, source);
  if (!text) return { ok: false, reason: 'notFound' };
  const dedupeKey = (s: string) => s.toLowerCase().replace(/[\p{P}\s]+/gu, ' ').trim();
  // The source itself counts as seen: memory matches often return the English word untranslated.
  const seen = new Set([dedupeKey(text), dedupeKey(source)]);
  const alternatives: string[] = [];
  if (source.split(/\s+/).length <= 4) {
    const sourceHasPunct = /[.!?]$/.test(source.trim());
    for (const m of d.matches) {
      let alt = cleanTranslation(m.translation, source);
      if (!sourceHasPunct) alt = alt.replace(/[.!?]+$/, '');
      if (!alt || Number(m.quality) < 50 || seen.has(dedupeKey(alt)) || alt.length > 80) continue;
      seen.add(dedupeKey(alt));
      alternatives.push(alt);
      if (alternatives.length >= 3) break;
    }
  }
  return { ok: true, data: { text, alternatives } };
}

/** Split long text into chunks under the 500-byte limit, at sentence boundaries where possible. */
export function chunkForMyMemory(text: string): string[] {
  const bytes = (s: string) => new TextEncoder().encode(s).length;
  if (bytes(text) <= MAX_BYTES) return [text];
  const chunks: string[] = [];
  let current = '';
  const pieces = sentenceSpans(text).map((s) => text.slice(s.start, s.end));
  for (const piece of pieces.length ? pieces : [text]) {
    let p = piece;
    while (bytes(p) > MAX_BYTES) {
      // A single huge sentence: cut at the last space that fits.
      let cut = p.length;
      while (cut > 0 && bytes(p.slice(0, cut)) > MAX_BYTES) cut = p.lastIndexOf(' ', cut - 1);
      if (cut <= 0) cut = Math.floor(MAX_BYTES / 4);
      chunks.push(p.slice(0, cut).trim());
      p = p.slice(cut).trim();
    }
    if (bytes(`${current} ${p}`) > MAX_BYTES) {
      if (current) chunks.push(current);
      current = p;
    } else current = current ? `${current} ${p}` : p;
  }
  if (current) chunks.push(current);
  return chunks.filter(Boolean);
}

export async function translateMyMemory(text: string, signal: AbortSignal | undefined, email: string): Promise<Outcome<Translation>> {
  const parts: string[] = [];
  let alternatives: string[] = [];
  for (const chunk of chunkForMyMemory(text)) {
    const params = new URLSearchParams({ q: chunk, langpair: 'en|id' });
    if (email.includes('@')) params.set('de', email);
    const r = await getJson('mymemory', `https://api.mymemory.translated.net/get?${params}`, signal, 8000);
    if (!r.ok) return r;
    const p = parseMyMemory(r.json, chunk);
    if (!p.ok) {
      if (p.reason === 'quota') pauseUntilTomorrow('mymemory');
      return { ok: false, reason: p.reason };
    }
    parts.push(p.data.text);
    if (parts.length === 1) alternatives = p.data.alternatives;
  }
  return { ok: true, data: { text: parts.join(' '), alternatives }, source: SOURCE };
}
