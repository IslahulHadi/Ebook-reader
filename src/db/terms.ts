import { db, newId, type Card, type CardType, type Context, type Term, type TermKind, type TermStatus } from './schema';
import { getScheduler, type Scheduler } from '../srs/scheduler';
import { normalizeToken } from '../text/normalize';

export interface SaveContext {
  bookId: string;
  bookTitle: string;
  sentence: string;
  targetStart: number;
  targetEnd: number;
  sentenceTranslation?: string;
}

export interface TermDetails {
  meaningId?: string;
  definitionEn?: string;
  ipa?: string;
  audioUrl?: string;
  note?: string;
}

function emptyTerm(key: string, kind: TermKind, status: TermStatus, now: number): Term {
  return {
    key,
    kind,
    status,
    forms: [],
    meaningId: '',
    definitionEn: '',
    ipa: '',
    audioUrl: '',
    note: '',
    createdAt: now,
    updatedAt: now,
  };
}

function mergeDetails(term: Term, details: TermDetails | undefined): void {
  if (!details) return;
  // Only fill empty fields: the user's own edits win over fetched data.
  for (const k of ['meaningId', 'definitionEn', 'ipa', 'audioUrl', 'note'] as const) {
    const v = details[k];
    if (v && !term[k]) term[k] = v;
  }
}

async function ensureCards(scheduler: Scheduler, termKey: string, context: Context | undefined, now: number): Promise<void> {
  const types: CardType[] = ['recognition'];
  if (context && context.targetEnd > context.targetStart) types.push('cloze');
  for (const type of types) {
    const id = `${termKey}|${type}`;
    const existing = await db.cards.get(id);
    if (existing) {
      if (existing.suspended) await db.cards.update(id, { suspended: 0, updatedAt: now });
      continue;
    }
    const fsrs = scheduler.newCard({ now: new Date(now) });
    const card: Card = {
      id,
      termKey,
      type,
      contextId: context?.id ?? '',
      suspended: 0,
      fsrs,
      due: fsrs.dueAt.getTime(),
      isNew: 1,
      introducedAt: 0,
      createdAt: now,
      updatedAt: now,
    };
    await db.cards.put(card);
  }
}

/**
 * Set a word or phrase's status. "learning" also stores the sentence and creates flashcards;
 * "known" and "ignored" suspend existing cards.
 */
export async function setTermStatus(input: {
  key: string;
  kind: TermKind;
  surface: string;
  status: TermStatus;
  context?: SaveContext;
  details?: TermDetails;
}): Promise<void> {
  const now = Date.now();
  const form = input.kind === 'word' ? normalizeToken(input.surface) : input.surface.toLowerCase().trim();
  // Resolved before the transaction: awaiting non-Dexie async work inside one can end it early.
  const scheduler = await getScheduler();
  await db.transaction('rw', [db.terms, db.contexts, db.cards], async () => {
    const term = (await db.terms.get(input.key)) ?? emptyTerm(input.key, input.kind, input.status, now);
    term.status = input.status;
    term.updatedAt = now;
    if (form && form !== input.key && !term.forms.includes(form)) term.forms.push(form);
    mergeDetails(term, input.details);

    let context: Context | undefined;
    if (input.context) {
      const existing = await db.contexts
        .where('termKey')
        .equals(input.key)
        .filter((c) => c.sentence === input.context!.sentence)
        .first();
      context = existing ?? {
        id: newId(),
        termKey: input.key,
        createdAt: now,
        sentenceTranslation: '',
        ...input.context,
      };
      if (!existing) await db.contexts.put(context);
      else if (input.context.sentenceTranslation && !existing.sentenceTranslation) {
        await db.contexts.update(existing.id, { sentenceTranslation: input.context.sentenceTranslation });
      }
    }
    await db.terms.put(term);

    if (input.status === 'learning') {
      context ??= await latestContext(input.key);
      await ensureCards(scheduler, input.key, context, now);
    } else {
      await db.cards.where('termKey').equals(input.key).modify({ suspended: 1, updatedAt: now });
    }
  });
}

export async function latestContext(termKey: string): Promise<Context | undefined> {
  const all = await db.contexts.where('termKey').equals(termKey).sortBy('createdAt');
  return all[all.length - 1];
}

/** Update editable fields (the user's own meaning, note, …). */
export async function updateTerm(key: string, patch: Partial<Pick<Term, 'meaningId' | 'definitionEn' | 'note'>>): Promise<void> {
  await db.terms.update(key, { ...patch, updatedAt: Date.now() });
}

/** Forget a term entirely: it becomes "new" again. Saved sentences and cards are removed too. */
export async function deleteTerm(key: string): Promise<void> {
  await db.transaction('rw', [db.terms, db.contexts, db.cards, db.reviewLogs], async () => {
    const cardIds = (await db.cards.where('termKey').equals(key).primaryKeys()) as string[];
    await db.reviewLogs.where('cardId').anyOf(cardIds).delete();
    await db.cards.where('termKey').equals(key).delete();
    await db.contexts.where('termKey').equals(key).delete();
    await db.terms.delete(key);
  });
}

/** Move a term to a different base form (e.g. the lemmatiser picked "leaf" but "leave" was meant). */
export async function rekeyTerm(oldKey: string, newKeyRaw: string): Promise<string> {
  const newKey = newKeyRaw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!newKey || newKey === oldKey) return oldKey;
  const now = Date.now();
  await db.transaction('rw', [db.terms, db.contexts, db.cards, db.reviewLogs], async () => {
    const old = await db.terms.get(oldKey);
    if (!old) return;
    const target = (await db.terms.get(newKey)) ?? { ...old, key: newKey, forms: [], createdAt: now };
    const forms = new Set([...target.forms, ...old.forms, oldKey]);
    forms.delete(newKey);
    target.forms = [...forms];
    target.kind = newKey.includes(' ') ? 'phrase' : 'word';
    target.status = old.status;
    target.updatedAt = now;
    for (const k of ['meaningId', 'definitionEn', 'ipa', 'audioUrl', 'note'] as const) {
      if (!target[k]) target[k] = old[k];
    }
    await db.terms.put(target);
    await db.terms.delete(oldKey);
    await db.contexts.where('termKey').equals(oldKey).modify({ termKey: newKey });

    const oldCards = await db.cards.where('termKey').equals(oldKey).toArray();
    for (const card of oldCards) {
      const id = `${newKey}|${card.type}`;
      if (!(await db.cards.get(id))) {
        await db.cards.put({ ...card, id, termKey: newKey, updatedAt: now });
        await db.reviewLogs.where('cardId').equals(card.id).modify({ cardId: id });
      }
      await db.cards.delete(card.id);
    }
  });
  return newKey;
}

/**
 * Mark many "new" words as known at once (e.g. the rest of a chapter).
 * Returns the keys that were created, for undo.
 */
export async function markKnownBulk(words: { key: string; form: string }[]): Promise<string[]> {
  const now = Date.now();
  const created: string[] = [];
  await db.transaction('rw', db.terms, async () => {
    const keys = [...new Set(words.map((w) => w.key))];
    const existing = new Set((await db.terms.bulkGet(keys)).filter(Boolean).map((t) => t!.key));
    const rows = new Map<string, Term>();
    for (const w of words) {
      if (existing.has(w.key)) continue;
      const row = rows.get(w.key) ?? emptyTerm(w.key, 'word', 'known', now);
      if (w.form !== w.key && !row.forms.includes(w.form)) row.forms.push(w.form);
      rows.set(w.key, row);
    }
    await db.terms.bulkPut([...rows.values()]);
    created.push(...rows.keys());
  });
  return created;
}

export async function undoBulk(keys: string[]): Promise<void> {
  await db.terms.bulkDelete(keys);
}
