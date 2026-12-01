import { cacheGet, cachePut } from '../db/cache';
import { currentApiKey, getSettings, loadApiKey } from '../db/settings';
import { hashString } from '../text/normalize';
import type { Explanation, ExplainInput, ExplainResult } from './provider';

const PROMPT_VERSION = 1;

export function hasApiKey(): boolean {
  return currentApiKey().length > 0;
}

/** Calls Claude only when a key exists; the SDK is loaded on first use so the app stays light without it. */
export async function explainWithAi(input: ExplainInput, signal?: AbortSignal): Promise<ExplainResult> {
  const key = await loadApiKey();
  if (!key) return { ok: false, message: 'Isi API key di Pengaturan untuk memakai AI.' };
  const { aiModel } = await getSettings();
  const cacheKey = `ai|v${PROMPT_VERSION}|${aiModel}|${input.kind}|${input.target.toLowerCase()}|${hashString(input.sentence)}`;
  const cached = await cacheGet<Explanation>(cacheKey);
  if (cached?.status === 'ok') return { ok: true, data: cached.data, model: aiModel };

  const { createClaudeProvider } = await import('./claude');
  const result = await createClaudeProvider(key, aiModel).explain(input, signal);
  if (result.ok) await cachePut(cacheKey, { status: 'ok', data: result.data });
  return result;
}

export async function testApiKey(key: string): Promise<{ ok: boolean; message: string }> {
  const { aiModel } = await getSettings();
  const { createClaudeProvider } = await import('./claude');
  return createClaudeProvider(key, aiModel).testKey();
}
