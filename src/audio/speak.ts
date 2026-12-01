import { sentenceSpans } from '../text/sentences';

let voicesReady: Promise<SpeechSynthesisVoice[]> | null = null;

export function speechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

/** Voices load asynchronously in Chrome; wait for them (at most 1.5 s). */
export function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!speechSupported()) return Promise.resolve([]);
  voicesReady ??= new Promise((resolve) => {
    const now = speechSynthesis.getVoices();
    if (now.length) return resolve(now);
    const done = () => resolve(speechSynthesis.getVoices());
    speechSynthesis.addEventListener('voiceschanged', done, { once: true });
    setTimeout(done, 1500);
  });
  return voicesReady;
}

export function englishVoices(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  return voices
    .filter((v) => v.lang.toLowerCase().startsWith('en'))
    .sort((a, b) => Number(b.localService) - Number(a.localService) || Number(b.lang === 'en-US') - Number(a.lang === 'en-US'));
}

async function pickVoice(voiceURI: string): Promise<SpeechSynthesisVoice | null> {
  const voices = englishVoices(await loadVoices());
  return voices.find((v) => v.voiceURI === voiceURI) ?? voices[0] ?? null;
}

/** Speak English text, sentence by sentence (long utterances get cut off in Chrome). */
export async function speak(text: string, options: { voiceURI?: string; rate?: number } = {}): Promise<void> {
  if (!speechSupported() || !text.trim()) return;
  speechSynthesis.cancel();
  const voice = await pickVoice(options.voiceURI ?? '');
  const parts = sentenceSpans(text).map((s) => text.slice(s.start, s.end));
  for (const part of parts.length ? parts : [text]) {
    const u = new SpeechSynthesisUtterance(part);
    u.lang = voice?.lang ?? 'en-US';
    if (voice) u.voice = voice;
    u.rate = options.rate ?? 0.95;
    speechSynthesis.speak(u);
  }
}

export function stopSpeaking(): void {
  if (speechSupported()) speechSynthesis.cancel();
}

/** Recorded pronunciation from the dictionary, with speech synthesis as the fallback. */
export async function playWord(word: string, audioUrl: string, options: { voiceURI?: string; rate?: number } = {}): Promise<void> {
  if (audioUrl) {
    try {
      stopSpeaking();
      await new Audio(audioUrl).play();
      return;
    } catch {
      // fall back to synthesis
    }
  }
  await speak(word, options);
}
