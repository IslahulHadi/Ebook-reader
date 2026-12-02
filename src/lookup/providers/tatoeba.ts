import { z } from 'zod';
import { getJson } from '../http';
import type { ExampleSentence, Outcome } from '../types';

const schema = z.looseObject({
  data: z.array(z.looseObject({ id: z.number(), text: z.string(), license: z.string().nullable().catch(null) })),
});

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Sentences that contain the term as whole words, short enough to read at a glance. */
export function parseTatoeba(json: unknown, forms: string[]): ExampleSentence[] {
  const parsed = schema.safeParse(json);
  if (!parsed.success) return [];
  const patterns = forms.filter(Boolean).map((f) => new RegExp(`(^|[^\\p{L}])${escapeRegExp(f).replace(/ /g, '\\s+')}($|[^\\p{L}])`, 'iu'));
  const out: ExampleSentence[] = [];
  const seen = new Set<string>();
  for (const s of parsed.data.data) {
    const text = s.text.trim();
    if (text.length < 15 || text.length > 160 || seen.has(text.toLowerCase())) continue;
    if (patterns.length && !patterns.some((p) => p.test(text))) continue;
    seen.add(text.toLowerCase());
    out.push({
      en: text,
      source: { name: 'Tatoeba', url: `https://tatoeba.org/en/sentences/show/${s.id}`, license: s.license ?? 'CC BY 2.0 FR' },
    });
    if (out.length >= 4) break;
  }
  return out;
}

/**
 * Tatoeba's search is stemmed: a plain "impression" mostly returns "Impressive!" and "Dress to impress.".
 * `=word` asks for that exact word; phrases and words with hyphens or apostrophes go in quotes.
 * Search operators are stripped so a form cannot change the query.
 */
export function tatoebaQuery(forms: string[]): string {
  const clean = forms.map((f) => f.toLowerCase().replace(/[^\p{L}\p{N}'’ -]+/gu, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  return [...new Set(clean)]
    .slice(0, 6)
    .map((f) => (/^[\p{L}\p{N}]+$/u.test(f) ? `=${f}` : `"${f}"`))
    .join(' | ');
}

export async function tatoebaExamples(forms: string[], signal?: AbortSignal): Promise<Outcome<ExampleSentence[]>> {
  const q = tatoebaQuery(forms);
  if (!q) return { ok: false, reason: 'notFound' };
  // 5–25 words: long enough to show the word in use, short enough to read at a glance.
  const params = new URLSearchParams({ lang: 'eng', q, sort: 'relevance', word_count: '5-25', limit: '40' });
  const r = await getJson('tatoeba', `https://api.tatoeba.org/unstable/sentences?${params}`, signal, 8000);
  if (!r.ok) return r;
  const list = parseTatoeba(r.json, forms);
  return list.length ? { ok: true, data: list, source: { name: 'Tatoeba', url: 'https://tatoeba.org', license: 'CC BY 2.0 FR' } } : { ok: false, reason: 'notFound' };
}
