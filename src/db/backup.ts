import { z } from 'zod';
import { db, type Card, type Context, type Progress, type ReviewLog, type Term } from './schema';
import { reviveFsrsCard } from '../srs/scheduler';

const APP = 'baca-belajar';
const VERSION = 1;

/** Everything except book files, the lookup cache and the API key. */
export async function exportBackup(): Promise<string> {
  const [terms, contexts, cards, reviewLogs, progress, settings, books] = await Promise.all([
    db.terms.toArray(),
    db.contexts.toArray(),
    db.cards.toArray(),
    db.reviewLogs.toArray(),
    db.progress.toArray(),
    db.settings.toArray(),
    db.books.toArray(),
  ]);
  return JSON.stringify({
    app: APP,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    terms,
    contexts,
    cards,
    reviewLogs: reviewLogs.map(({ id: _id, ...rest }) => rest),
    progress,
    settings,
    books: books.map((b) => ({ id: b.id, title: b.title, author: b.author })),
  });
}

const termSchema = z.looseObject({
  key: z.string().min(1),
  kind: z.enum(['word', 'phrase']),
  status: z.enum(['learning', 'known', 'ignored']),
  forms: z.array(z.string()),
  meaningId: z.string().catch(''),
  definitionEn: z.string().catch(''),
  ipa: z.string().catch(''),
  audioUrl: z.string().catch(''),
  note: z.string().catch(''),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const contextSchema = z.looseObject({
  id: z.string().min(1),
  termKey: z.string().min(1),
  bookId: z.string(),
  bookTitle: z.string(),
  sentence: z.string(),
  targetStart: z.number(),
  targetEnd: z.number(),
  sentenceTranslation: z.string().catch(''),
  createdAt: z.number(),
});

const cardSchema = z.looseObject({
  id: z.string().min(1),
  termKey: z.string().min(1),
  type: z.enum(['recognition', 'cloze']),
  contextId: z.string(),
  suspended: z.union([z.literal(0), z.literal(1)]),
  fsrs: z.looseObject({ dueAt: z.union([z.string(), z.number()]) }),
  due: z.number(),
  isNew: z.union([z.literal(0), z.literal(1)]),
  introducedAt: z.number(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const logSchema = z.looseObject({
  cardId: z.string(),
  reviewedAt: z.number(),
  rating: z.number(),
  log: z.unknown(),
});

const progressSchema = z.looseObject({
  bookId: z.string(),
  spineIndex: z.number(),
  blockIndex: z.number(),
  charOffset: z.number(),
  percent: z.number(),
  updatedAt: z.number(),
});

const backupSchema = z.object({
  app: z.literal(APP),
  version: z.number().max(VERSION),
  terms: z.array(termSchema),
  contexts: z.array(contextSchema),
  cards: z.array(cardSchema),
  reviewLogs: z.array(logSchema),
  progress: z.array(progressSchema),
  settings: z.array(z.object({ key: z.string(), value: z.unknown() })),
});

export interface ImportSummary {
  terms: number;
  cards: number;
  contexts: number;
  reviewLogs: number;
}

/** Merge a backup into the current data. For the same item, the newer one wins; forms are combined. */
export async function importBackup(json: string): Promise<ImportSummary> {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error('File bukan JSON yang valid.');
  }
  const parsed = backupSchema.safeParse(raw);
  if (!parsed.success) throw new Error('File ini bukan cadangan Baca & Belajar, atau formatnya rusak.');
  const data = parsed.data;
  const summary: ImportSummary = { terms: 0, cards: 0, contexts: 0, reviewLogs: 0 };

  await db.transaction('rw', [db.terms, db.contexts, db.cards, db.reviewLogs, db.progress, db.settings], async () => {
    for (const incoming of data.terms as unknown as Term[]) {
      const current = await db.terms.get(incoming.key);
      if (!current) {
        await db.terms.put(incoming);
        summary.terms++;
        continue;
      }
      const winner = incoming.updatedAt > current.updatedAt ? incoming : current;
      const forms = [...new Set([...current.forms, ...incoming.forms])];
      if (winner !== current || forms.length !== current.forms.length) {
        await db.terms.put({ ...winner, forms });
        summary.terms++;
      }
    }
    for (const c of data.contexts as unknown as Context[]) {
      if (!(await db.contexts.get(c.id))) {
        await db.contexts.put(c);
        summary.contexts++;
      }
    }
    for (const raw of data.cards) {
      const incoming = { ...(raw as unknown as Card), fsrs: reviveFsrsCard(raw.fsrs) };
      const current = await db.cards.get(incoming.id);
      if (!current || incoming.updatedAt > current.updatedAt) {
        await db.cards.put(incoming);
        summary.cards++;
      }
    }
    for (const log of data.reviewLogs as unknown as ReviewLog[]) {
      const dup = await db.reviewLogs
        .where('cardId')
        .equals(log.cardId)
        .filter((l) => l.reviewedAt === log.reviewedAt)
        .first();
      if (!dup) {
        await db.reviewLogs.add({ cardId: log.cardId, reviewedAt: log.reviewedAt, rating: log.rating, log: log.log });
        summary.reviewLogs++;
      }
    }
    for (const p of data.progress as unknown as Progress[]) {
      const current = await db.progress.get(p.bookId);
      if (!current || p.updatedAt > current.updatedAt) await db.progress.put(p);
    }
    for (const s of data.settings) await db.settings.put(s);
  });
  return summary;
}
