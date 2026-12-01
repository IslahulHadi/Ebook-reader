import type { FailReason } from './types';

const pausedUntil = new Map<string, number>();

export function pauseProvider(provider: string, ms: number): void {
  pausedUntil.set(provider, Date.now() + ms);
}

export function pauseUntilTomorrow(provider: string): void {
  const d = new Date();
  d.setHours(24, 5, 0, 0);
  pausedUntil.set(provider, d.getTime());
}

export function isPaused(provider: string): boolean {
  return (pausedUntil.get(provider) ?? 0) > Date.now();
}

export function resetPauses(): void {
  pausedUntil.clear();
}

export type JsonResult = { ok: true; status: number; json: unknown } | { ok: false; reason: FailReason };

const DEFAULT_TIMEOUT = 6000;

/**
 * GET a JSON document with a timeout, cancellation and per-provider back-off.
 * A 429 without CORS headers reaches the page as a network error, so network errors also pause the provider briefly.
 */
export async function getJson(provider: string, url: string, signal?: AbortSignal, timeoutMs = DEFAULT_TIMEOUT): Promise<JsonResult> {
  if (isPaused(provider)) return { ok: false, reason: 'rateLimited' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, reason: 'offline' };
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await fetch(url, { signal: combined, credentials: 'omit', referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' } });
  } catch {
    if (signal?.aborted) return { ok: false, reason: 'aborted' };
    if (timeout.aborted) return { ok: false, reason: 'timeout' };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, reason: 'offline' };
    pauseProvider(provider, 60_000);
    return { ok: false, reason: 'network' };
  }
  if (res.status === 404) return { ok: false, reason: 'notFound' };
  if (res.status === 429) {
    const retry = Number(res.headers.get('Retry-After'));
    pauseProvider(provider, Number.isFinite(retry) && retry > 0 ? retry * 1000 : 5 * 60_000);
    return { ok: false, reason: 'rateLimited' };
  }
  if (res.status >= 500) return { ok: false, reason: 'server' };
  if (!res.ok) return { ok: false, reason: 'badResponse' };
  try {
    return { ok: true, status: res.status, json: await res.json() };
  } catch {
    if (signal?.aborted) return { ok: false, reason: 'aborted' };
    return { ok: false, reason: 'badResponse' };
  }
}

/** Plain text from an HTML fragment, parsed inertly (nothing loads, nothing runs). */
export function htmlToText(html: string): string {
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return (doc.body.textContent ?? '').replace(/\s+/g, ' ').trim();
  }
  return decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}
