import { z } from 'zod';
import { getJson } from '../http';
import type { DictEntry, Outcome } from '../types';

export const DICTIONARY_API = 'https://api.dictionaryapi.dev';
const SOURCE = { name: 'Free Dictionary API (Wiktionary)', url: 'https://dictionaryapi.dev', license: 'CC BY-SA' };

const schema = z.array(
  z.looseObject({
    word: z.string(),
    phonetic: z.string().optional(),
    phonetics: z.array(z.looseObject({ text: z.string().optional(), audio: z.string().optional() })).optional(),
    meanings: z.array(
      z.looseObject({
        partOfSpeech: z.string().catch(''),
        definitions: z.array(z.looseObject({ definition: z.string(), example: z.string().optional() })),
      }),
    ),
  }),
);

export function parseDictionaryApi(json: unknown): DictEntry | null {
  const parsed = schema.safeParse(json);
  if (!parsed.success || parsed.data.length === 0) return null;
  const entries = parsed.data;
  const phonetics = entries.flatMap((e) => e.phonetics ?? []);
  const audios = phonetics.map((p) => p.audio ?? '').filter((a) => a.startsWith(`${DICTIONARY_API}/`));
  const audioUrl = audios.find((a) => a.includes('-us.')) ?? audios[0] ?? '';
  const phonetic = entries.find((e) => e.phonetic)?.phonetic ?? phonetics.find((p) => p.text)?.text ?? '';

  // Merge parts of speech across entries, keeping the first senses of each.
  const byPos = new Map<string, { definition: string; example?: string }[]>();
  for (const e of entries) {
    for (const m of e.meanings) {
      const list = byPos.get(m.partOfSpeech) ?? [];
      for (const d of m.definitions) if (d.definition.trim()) list.push({ definition: d.definition.trim(), example: d.example?.trim() || undefined });
      byPos.set(m.partOfSpeech, list);
    }
  }
  const meanings = [...byPos.entries()]
    .filter(([, senses]) => senses.length > 0)
    .slice(0, 4)
    .map(([partOfSpeech, senses]) => ({ partOfSpeech, senses: senses.slice(0, 4) }));
  if (meanings.length === 0) return null;
  return { word: entries[0].word, phonetic, audioUrl, meanings };
}

export async function lookupDictionaryApi(word: string, signal?: AbortSignal): Promise<Outcome<DictEntry>> {
  const r = await getJson('dictionaryapi', `${DICTIONARY_API}/api/v2/entries/en/${encodeURIComponent(word)}`, signal);
  if (!r.ok) return r;
  const entry = parseDictionaryApi(r.json);
  return entry ? { ok: true, data: entry, source: SOURCE } : { ok: false, reason: 'notFound' };
}
