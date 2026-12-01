import { z } from 'zod';

export const ExplanationSchema = z.object({
  meaningId: z.string().describe('Indonesian meaning of the target as used in this sentence, short (1-6 words).'),
  simpleDefinition: z.string().describe('Simple English definition a learner at B1 level understands, one sentence.'),
  baseForm: z.string().describe('Dictionary base form of the target (e.g. "run" for "ran", "give up" for "gave up"). Empty for a whole sentence.'),
  partOfSpeech: z.string().describe('Part of speech in English (noun, verb, phrasal verb, idiom, ...). Empty for a whole sentence.'),
  sentenceTranslation: z.string().describe('Natural Indonesian translation of the whole sentence.'),
  explanationId: z.string().describe('In Indonesian: why it means this here, nuance, grammar or common mistakes. 1-3 short sentences.'),
  examples: z
    .array(z.object({ en: z.string(), id: z.string() }))
    .describe('2-3 new, natural example sentences using the target in the same sense, each with an Indonesian translation.'),
});

export type Explanation = z.infer<typeof ExplanationSchema>;

export interface ExplainInput {
  kind: 'word' | 'phrase' | 'passage';
  target: string;
  sentence: string;
}

export type ExplainResult = { ok: true; data: Explanation; model: string } | { ok: false; message: string; aborted?: boolean };

export interface AiProvider {
  explain(input: ExplainInput, signal?: AbortSignal): Promise<ExplainResult>;
  testKey(): Promise<{ ok: boolean; message: string }>;
}

export const AI_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (paling akurat)', price: '$4 / $20 per juta token' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (seimbang)', price: '$2 / $10 per juta token' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (paling murah, ±40x lebih murah dari Opus)', price: '$0,10 / $0,50 per juta token' },
] as const;
