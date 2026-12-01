import { z } from 'zod';
import { getJson, htmlToText } from '../http';
import type { DictEntry, Outcome } from '../types';

const SOURCE = { name: 'Wiktionary', url: 'https://en.wiktionary.org', license: 'CC BY-SA 4.0' };

const schema = z.looseObject({
  en: z
    .array(
      z.looseObject({
        partOfSpeech: z.string().catch(''),
        language: z.string().catch(''),
        definitions: z.array(
          z.looseObject({
            definition: z.string(),
            examples: z.array(z.string()).optional(),
            parsedExamples: z.array(z.looseObject({ example: z.string() })).optional(),
          }),
        ),
      }),
    )
    .optional(),
});

const FORM_OF = /^(?:.*?\b(?:past|participle|plural|singular|comparative|superlative|tense|form|spelling)\b.*?)\bof\s+([A-Za-z][A-Za-z' -]*?)\s*[.;:]?$/i;

export function parseWiktionary(json: unknown): DictEntry | null {
  const parsed = schema.safeParse(json);
  if (!parsed.success || !parsed.data.en) return null;
  const sections = parsed.data.en.filter((s) => !s.language || s.language === 'English');
  const meanings: DictEntry['meanings'] = [];
  let viaForm: string | undefined;
  let allFormOf = true;
  for (const s of sections) {
    const senses: { definition: string; example?: string }[] = [];
    for (const d of s.definitions) {
      const definition = htmlToText(d.definition);
      if (!definition) continue;
      const formMatch = FORM_OF.exec(definition);
      if (formMatch && definition.length < 120) viaForm ??= formMatch[1].trim().toLowerCase();
      else allFormOf = false;
      const exampleHtml = d.parsedExamples?.[0]?.example ?? d.examples?.[0];
      const example = exampleHtml ? htmlToText(exampleHtml) : undefined;
      senses.push({ definition, example: example || undefined });
      if (senses.length >= 4) break;
    }
    if (senses.length > 0) meanings.push({ partOfSpeech: s.partOfSpeech.toLowerCase(), senses });
    if (meanings.length >= 4) break;
  }
  if (meanings.length === 0) return null;
  return { word: '', phonetic: '', audioUrl: '', meanings, viaForm: allFormOf ? viaForm : undefined };
}

export async function lookupWiktionary(word: string, signal?: AbortSignal): Promise<Outcome<DictEntry>> {
  const r = await getJson('wiktionary', `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(word)}`, signal);
  if (!r.ok) return r;
  const entry = parseWiktionary(r.json);
  if (!entry) return { ok: false, reason: 'notFound' };
  entry.word = word;
  return { ok: true, data: entry, source: { ...SOURCE, url: `https://en.wiktionary.org/wiki/${encodeURIComponent(word)}` } };
}
