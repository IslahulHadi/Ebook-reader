import { DefaultScheduler, Rating } from 'ts-fsrs';

export type Grade = 1 | 2 | 3 | 4;

/** The card fields this app relies on. ts-fsrs stores more; everything is kept as-is. */
export interface FsrsCard {
  cardId: string | number;
  stability: number;
  difficulty: number;
  dueAt: Date;
  lastReviewAt: Date | null;
  reps: number;
  lapses: number;
  scheduledDays: number;
  state: number;
  scheduleStatus: string;
  [field: string]: unknown;
}

/**
 * Narrow view of the ts-fsrs scheduler. Its own types describe the default model (FSRS-7);
 * this app pins FSRS-6, so the shape is declared here instead.
 */
export interface Scheduler {
  newCard(input: { now: Date }): FsrsCard;
  review(input: { card: FsrsCard; grade: Grade; now: Date }): { card: FsrsCard; revlog: unknown };
  preview(input: { card: FsrsCard; now: Date }): Iterable<{ grade: number; card: { dueAt: Date } }>;
}

export const GRADES: { grade: Grade; label: string; key: string }[] = [
  { grade: Rating.Again as Grade, label: 'Lupa', key: '1' },
  { grade: Rating.Hard as Grade, label: 'Sulit', key: '2' },
  { grade: Rating.Good as Grade, label: 'Bisa', key: '3' },
  { grade: Rating.Easy as Grade, label: 'Mudah', key: '4' },
];

const schedulers = new Map<string, Promise<Scheduler>>();

/** FSRS-6 is pinned explicitly: ts-fsrs 6 defaults to FSRS-7, and changing models later would reshape intervals. */
export function getScheduler(options: { fuzz?: boolean } = {}): Promise<Scheduler> {
  const fuzz = options.fuzz ?? true;
  const id = String(fuzz);
  let s = schedulers.get(id);
  if (!s) {
    s = DefaultScheduler({ version: 'FSRS-6', enableFuzz: fuzz, desiredRetention: 0.9, maximumInterval: 3650 }) as unknown as Promise<Scheduler>;
    schedulers.set(id, s);
  }
  return s;
}

export async function newFsrsCard(now: Date, options?: { fuzz?: boolean }): Promise<FsrsCard> {
  return (await getScheduler(options)).newCard({ now });
}

export async function reviewCard(card: FsrsCard, grade: Grade, now: Date, options?: { fuzz?: boolean }) {
  const s = await getScheduler(options);
  const result = s.review({ card, grade, now });
  return { card: result.card, log: result.revlog };
}

/** Next due date for each grade, for labels on the buttons. */
export async function previewDue(card: FsrsCard, now: Date, options?: { fuzz?: boolean }): Promise<Record<Grade, Date>> {
  const s = await getScheduler(options);
  const out = {} as Record<Grade, Date>;
  for (const item of s.preview({ card, now })) {
    out[item.grade as Grade] = new Date(item.card.dueAt);
  }
  return out;
}

/** Short Indonesian label for an interval: "10 mnt", "3 hr", "2 bln". */
export function intervalLabel(from: Date, to: Date): string {
  const min = Math.max(1, Math.round((to.getTime() - from.getTime()) / 60000));
  if (min < 60) return `${min} mnt`;
  const hours = min / 60;
  if (hours < 24) return `${Math.round(hours)} jam`;
  const days = hours / 24;
  if (days < 30) return `${Math.round(days)} hr`;
  if (days < 365) return `${Math.round(days / 30)} bln`;
  return `${(days / 365).toFixed(1)} thn`;
}

/** Cards restored from JSON have date strings; the scheduler needs Date objects. */
export function reviveFsrsCard(raw: unknown): FsrsCard {
  const c = { ...(raw as Record<string, unknown>) };
  for (const k of ['dueAt', 'lastReviewAt']) {
    const v = c[k];
    if (typeof v === 'string' || typeof v === 'number') c[k] = new Date(v);
  }
  return c as unknown as FsrsCard;
}
