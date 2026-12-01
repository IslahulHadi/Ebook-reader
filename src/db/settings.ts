import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './schema';

export type Theme = 'light' | 'sepia' | 'dark';
export type AiModel = 'claude-opus-5-5' | 'claude-sonnet-5-5' | 'claude-haiku-5-5';

export interface AppSettings {
  theme: Theme;
  fontSize: number;
  lineHeight: number;
  highlightNew: boolean;
  highlightLearning: boolean;
  voiceURI: string;
  speechRate: number;
  newCardsPerDay: number;
  myMemoryEmail: string;
  aiModel: AiModel;
  rememberKey: boolean;
  /** The welcome sheet was dismissed. */
  welcomed: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'light',
  fontSize: 20,
  lineHeight: 1.7,
  highlightNew: true,
  highlightLearning: true,
  voiceURI: '',
  speechRate: 0.95,
  newCardsPerDay: 15,
  myMemoryEmail: '',
  aiModel: 'claude-opus-5-5',
  rememberKey: false,
  welcomed: false,
};

const KEY = 'app';

export async function getSettings(): Promise<AppSettings> {
  const row = await db.settings.get(KEY);
  return { ...DEFAULT_SETTINGS, ...((row?.value as Partial<AppSettings>) ?? {}) };
}

export async function updateSettings(patch: Partial<AppSettings>): Promise<void> {
  await db.transaction('rw', db.settings, async () => {
    const current = await getSettings();
    await db.settings.put({ key: KEY, value: { ...current, ...patch } });
  });
}

export function useSettings(): AppSettings {
  return useLiveQuery(getSettings, [], DEFAULT_SETTINGS);
}

// ---- API key ----------------------------------------------------------------
// Kept in memory, and in IndexedDB only when the user ticks "remember on this device".
// Never exported, never written to the lookup cache.

let memoryKey = '';
const keyListeners = new Set<() => void>();

export async function loadApiKey(): Promise<string> {
  if (memoryKey) return memoryKey;
  const row = await db.secrets.get('anthropic');
  memoryKey = typeof row?.value === 'string' ? row.value : '';
  return memoryKey;
}

export function currentApiKey(): string {
  return memoryKey;
}

export async function saveApiKey(key: string, remember: boolean): Promise<void> {
  memoryKey = key.trim();
  if (remember && memoryKey) await db.secrets.put({ key: 'anthropic', value: memoryKey });
  else await db.secrets.delete('anthropic');
  keyListeners.forEach((l) => l());
}

export async function deleteApiKey(): Promise<void> {
  memoryKey = '';
  await db.secrets.delete('anthropic');
  keyListeners.forEach((l) => l());
}

export function onApiKeyChange(listener: () => void): () => void {
  keyListeners.add(listener);
  return () => keyListeners.delete(listener);
}
