import { db, type Card } from '../db/schema';
import { reviewCard, type Grade } from './scheduler';

export function startOfDay(now: Date): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export interface QueueInfo {
  due: Card[];
  newCards: Card[];
  newLeftToday: number;
  /** Earliest due time among cards still in a learning step today, if any. */
  nextLearningAt: number | null;
}

/**
 * Cards to study now: due reviews first, then new cards up to the daily limit.
 * At most one new card per word per day, so the two cards of a word are not introduced together.
 */
export async function buildQueue(now: Date, newPerDay: number): Promise<QueueInfo> {
  const nowMs = now.getTime();
  const dayStart = startOfDay(now);
  const dayEnd = dayStart + 24 * 3600_000;

  const active = await db.cards.where('[suspended+isNew+due]').between([0, 0, -Infinity], [0, 0, dayEnd]).toArray();
  const due = active.filter((c) => c.due <= nowMs).sort((a, b) => a.due - b.due);
  const later = active.filter((c) => c.due > nowMs && c.fsrs.scheduleStatus !== 'review');
  const nextLearningAt = later.length ? Math.min(...later.map((c) => c.due)) : null;

  const introducedToday = await db.cards.where('introducedAt').aboveOrEqual(dayStart).toArray();
  const newLeftToday = Math.max(0, newPerDay - introducedToday.length);
  const termsSeenToday = new Set(introducedToday.map((c) => c.termKey));

  const candidates = await db.cards.where('[suspended+isNew+due]').between([0, 1, -Infinity], [0, 1, Infinity]).toArray();
  candidates.sort((a, b) => a.createdAt - b.createdAt || (a.type === 'recognition' ? -1 : 1));
  const newCards: Card[] = [];
  for (const c of candidates) {
    if (newCards.length >= newLeftToday) break;
    if (termsSeenToday.has(c.termKey)) continue;
    termsSeenToday.add(c.termKey);
    newCards.push(c);
  }
  return { due, newCards, newLeftToday, nextLearningAt };
}

export async function countDue(now: Date, newPerDay: number): Promise<number> {
  const q = await buildQueue(now, newPerDay);
  return q.due.length + q.newCards.length;
}

/** Apply a rating and log it. */
export async function answerCard(card: Card, grade: Grade, now: Date): Promise<Card> {
  const { card: fsrs, log } = await reviewCard(card.fsrs, grade, now);
  const updated: Card = {
    ...card,
    fsrs,
    due: fsrs.dueAt.getTime(),
    isNew: 0,
    introducedAt: card.isNew ? now.getTime() : card.introducedAt,
    updatedAt: now.getTime(),
  };
  await db.transaction('rw', [db.cards, db.reviewLogs], async () => {
    await db.cards.put(updated);
    await db.reviewLogs.add({ cardId: card.id, reviewedAt: now.getTime(), rating: grade, log });
  });
  return updated;
}
