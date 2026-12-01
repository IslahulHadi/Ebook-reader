import 'fake-indexeddb/auto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../../src/db/schema';
import { deleteTerm, markKnownBulk, rekeyTerm, setTermStatus, undoBulk } from '../../src/db/terms';
import { exportBackup, importBackup } from '../../src/db/backup';
import { answerCard, buildQueue } from '../../src/srs/queue';
import { checkAnswer, makeCloze, suggestedGrade } from '../../src/srs/cloze';
import { intervalLabel, newFsrsCard, previewDue, reviewCard, reviveFsrsCard } from '../../src/srs/scheduler';
import { loadLemmatizer } from '../../src/text/lemma';

const SENTENCE = 'The old man ran to the station.';
const ctx = { bookId: 'b1', bookTitle: 'Book', sentence: SENTENCE, targetStart: 12, targetEnd: 15 };

beforeAll(async () => {
  await loadLemmatizer();
});

beforeEach(async () => {
  vi.useRealTimers();
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe('cloze', () => {
  it('splits the sentence and grades answers', () => {
    expect(makeCloze(SENTENCE, 12, 15)).toEqual({ before: 'The old man ', answer: 'ran', after: ' to the station.' });
    expect(checkAnswer(' RAN ', 'ran', 'run')).toBe('correct');
    expect(checkAnswer('run', 'ran', 'run')).toBe('almost');
    expect(checkAnswer('runing', 'running', 'run')).toBe('almost');
    expect(checkAnswer('walk', 'ran', 'run')).toBe('wrong');
    expect(checkAnswer('', 'ran', 'run')).toBe('wrong');
    expect(suggestedGrade('correct')).toBe(3);
    expect(suggestedGrade('wrong')).toBe(1);
  });
});

describe('scheduler (FSRS-6)', () => {
  it('schedules a good answer later than a failed one and survives JSON', async () => {
    const now = new Date('2026-12-01T08:00:00Z');
    const card = await newFsrsCard(now, { fuzz: false });
    const due = await previewDue(card, now, { fuzz: false });
    expect(due[1].getTime()).toBeLessThan(due[3].getTime());
    expect(due[3].getTime()).toBeLessThan(due[4].getTime());
    const { card: after } = await reviewCard(card, 3, now, { fuzz: false });
    const revived = reviveFsrsCard(JSON.parse(JSON.stringify(after)));
    await expect(reviewCard(revived, 3, after.dueAt, { fuzz: false })).resolves.toBeTruthy();
    expect(intervalLabel(now, new Date(now.getTime() + 10 * 60000))).toBe('10 mnt');
    expect(intervalLabel(now, new Date(now.getTime() + 3 * 86400000))).toBe('3 hr');
  });
});

describe('terms and cards', () => {
  it('"learning" saves the sentence and creates two cards; "known" suspends them', async () => {
    await setTermStatus({ key: 'run', kind: 'word', surface: 'ran', status: 'learning', context: ctx, details: { meaningId: 'berlari' } });
    const term = await db.terms.get('run');
    expect(term).toMatchObject({ status: 'learning', forms: ['ran'], meaningId: 'berlari' });
    expect(await db.contexts.count()).toBe(1);
    const cards = await db.cards.where('termKey').equals('run').toArray();
    expect(cards.map((c) => c.type).sort()).toEqual(['cloze', 'recognition']);

    // Saving the same sentence again does not duplicate it.
    await setTermStatus({ key: 'run', kind: 'word', surface: 'running', status: 'learning', context: ctx });
    expect(await db.contexts.count()).toBe(1);
    expect((await db.terms.get('run'))!.forms).toEqual(['ran', 'running']);

    await setTermStatus({ key: 'run', kind: 'word', surface: 'run', status: 'known' });
    expect((await db.cards.where('termKey').equals('run').toArray()).every((c) => c.suspended === 1)).toBe(true);
  });

  it('keeps the user meaning when details arrive later', async () => {
    await setTermStatus({ key: 'run', kind: 'word', surface: 'ran', status: 'learning', details: { meaningId: 'berlari' } });
    await setTermStatus({ key: 'run', kind: 'word', surface: 'ran', status: 'learning', details: { meaningId: 'lari (otomatis)' } });
    expect((await db.terms.get('run'))!.meaningId).toBe('berlari');
  });

  it('re-keys a term with its cards, sentences and logs', async () => {
    await setTermStatus({ key: 'leaf', kind: 'word', surface: 'leaves', status: 'learning', context: { ...ctx, sentence: 'He leaves now.', targetStart: 3, targetEnd: 9 } });
    const card = (await db.cards.get('leaf|recognition'))!;
    await answerCard(card, 3, new Date());
    await rekeyTerm('leaf', 'leave');
    expect(await db.terms.get('leaf')).toBeUndefined();
    expect((await db.terms.get('leave'))!.forms).toContain('leaves');
    expect(await db.cards.get('leave|recognition')).toBeTruthy();
    expect(await db.contexts.where('termKey').equals('leave').count()).toBe(1);
    expect(await db.reviewLogs.where('cardId').equals('leave|recognition').count()).toBe(1);
  });

  it('bulk "known" only creates new rows and can be undone', async () => {
    await setTermStatus({ key: 'run', kind: 'word', surface: 'run', status: 'learning' });
    const created = await markKnownBulk([
      { key: 'run', form: 'ran' },
      { key: 'station', form: 'station' },
      { key: 'old', form: 'old' },
    ]);
    expect(created.sort()).toEqual(['old', 'station']);
    expect((await db.terms.get('run'))!.status).toBe('learning');
    await undoBulk(created);
    expect(await db.terms.count()).toBe(1);
  });

  it('deleting a term removes its cards and sentences', async () => {
    await setTermStatus({ key: 'run', kind: 'word', surface: 'ran', status: 'learning', context: ctx });
    await deleteTerm('run');
    expect(await db.cards.count()).toBe(0);
    expect(await db.contexts.count()).toBe(0);
  });
});

describe('review queue', () => {
  it('introduces one card per word per day, respects the limit, and brings cards back on time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T08:00:00'));
    await setTermStatus({ key: 'run', kind: 'word', surface: 'ran', status: 'learning', context: ctx });
    await setTermStatus({ key: 'station', kind: 'word', surface: 'station', status: 'learning', context: { ...ctx, targetStart: 23, targetEnd: 30 } });
    await setTermStatus({ key: 'old', kind: 'word', surface: 'old', status: 'learning', context: { ...ctx, targetStart: 4, targetEnd: 7 } });

    let q = await buildQueue(new Date(), 2);
    expect(q.newCards).toHaveLength(2);
    expect(new Set(q.newCards.map((c) => c.termKey)).size).toBe(2);
    expect(q.newCards.every((c) => c.type === 'recognition')).toBe(true);

    for (const c of q.newCards) await answerCard(c, 4, new Date());
    q = await buildQueue(new Date(), 2);
    expect(q.newCards).toHaveLength(0); // daily limit reached
    expect(q.due).toHaveLength(0);

    // "Easy" pushes the card days ahead; it is due again later, not today.
    vi.setSystemTime(new Date('2026-12-20T08:00:00'));
    q = await buildQueue(new Date(), 2);
    expect(q.due.map((c) => c.termKey).sort()).toEqual(['run', 'station']);
    vi.useRealTimers();
  });
});

describe('backup', () => {
  it('round-trips through export, wipe and import, and never includes the API key', async () => {
    await db.secrets.put({ key: 'anthropic', value: 'sk-ant-secret' });
    await setTermStatus({ key: 'run', kind: 'word', surface: 'ran', status: 'learning', context: ctx, details: { meaningId: 'berlari' } });
    const card = (await db.cards.get('run|recognition'))!;
    await answerCard(card, 3, new Date());
    const json = await exportBackup();
    expect(json).not.toContain('sk-ant-secret');

    await Promise.all([db.terms, db.contexts, db.cards, db.reviewLogs].map((t) => t.clear()));
    const summary = await importBackup(json);
    expect(summary).toMatchObject({ terms: 1, cards: 2, contexts: 1, reviewLogs: 1 });
    const restored = (await db.cards.get('run|recognition'))!;
    expect(restored.fsrs.dueAt).toBeInstanceOf(Date);
    await expect(answerCard(restored, 3, new Date(restored.due + 1000))).resolves.toBeTruthy();

    // Importing again changes nothing.
    expect(await importBackup(json)).toMatchObject({ terms: 0, cards: 0, contexts: 0, reviewLogs: 0 });
  });

  it('merges: newer wins, forms are combined', async () => {
    await setTermStatus({ key: 'run', kind: 'word', surface: 'ran', status: 'learning' });
    const json = await exportBackup();
    await db.terms.update('run', { forms: ['running'], updatedAt: Date.now() + 1000 });
    await importBackup(json);
    expect((await db.terms.get('run'))!.forms.sort()).toEqual(['ran', 'running']);
  });

  it('rejects files that are not backups', async () => {
    await expect(importBackup('{"hello":1}')).rejects.toThrow(/bukan cadangan/);
    await expect(importBackup('not json')).rejects.toThrow(/JSON/);
  });
});
