import { db } from './schema';

const DAY = 24 * 3600_000;
export const TTL_OK = 60 * DAY;
export const TTL_NOT_FOUND = 7 * DAY;

export type Cached<T> = { status: 'ok'; data: T } | { status: 'notFound' };

export async function cacheGet<T>(key: string): Promise<Cached<T> | null> {
  try {
    const row = await db.lookupCache.get(key);
    if (!row || row.expiresAt < Date.now()) return null;
    return row.status === 'ok' ? { status: 'ok', data: row.data as T } : { status: 'notFound' };
  } catch {
    return null;
  }
}

/** Only successes and "not found" are cached; errors never are. */
export async function cachePut(key: string, value: Cached<unknown>, ttl = value.status === 'ok' ? TTL_OK : TTL_NOT_FOUND): Promise<void> {
  const now = Date.now();
  try {
    await db.lookupCache.put({
      key,
      status: value.status,
      data: value.status === 'ok' ? value.data : null,
      fetchedAt: now,
      expiresAt: now + ttl,
    });
  } catch {
    // A full disk must not break a lookup.
  }
}

export async function pruneCache(): Promise<void> {
  await db.lookupCache.where('expiresAt').below(Date.now()).delete();
}
