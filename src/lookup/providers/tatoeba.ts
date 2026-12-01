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

export async function tatoebaExamples(query: string, forms: string[], signal?: AbortSignal): Promise<Outcome<ExampleSentence[]>> {
  const params = new URLSearchParams({ lang: 'eng', q: query, sort: 'relevance', limit: '30' });
  const r = await getJson('tatoeba', `https://api.tatoeba.org/unstable/sentences?${params}`, signal, 8000);
  if (!r.ok) return r;
  const list = parseTatoeba(r.json, forms);
  return list.length ? { ok: true, data: list, source: { name: 'Tatoeba', url: 'https://tatoeba.org', license: 'CC BY 2.0 FR' } } : { ok: false, reason: 'notFound' };
}
