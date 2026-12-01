import type { Term, TermStatus } from '../db/schema';
import { lemmaCandidates, lemmaOf } from '../text/lemma';
import { PhraseIndex } from '../text/phrases';

export type WordStatus = TermStatus | 'new';

/** In-memory view of the saved vocabulary, rebuilt whenever the terms table changes. */
export class VocabSnapshot {
  private readonly status = new Map<string, TermStatus>();
  private readonly formToKey = new Map<string, string>();
  readonly phrases: PhraseIndex;
  private readonly memo = new Map<string, { key: string; status: WordStatus }>();

  constructor(terms: Term[]) {
    const phraseKeys: string[] = [];
    for (const t of terms) {
      this.status.set(t.key, t.status);
      for (const f of t.forms) if (!this.formToKey.has(f)) this.formToKey.set(f, t.key);
      if (t.kind === 'phrase') phraseKeys.push(t.key);
    }
    this.phrases = new PhraseIndex(phraseKeys);
  }

  statusOf(key: string): WordStatus {
    return this.status.get(key) ?? 'new';
  }

  /** Term key and status for a normalised token: saved forms first, then base forms. */
  resolve(norm: string): { key: string; status: WordStatus } {
    const hit = this.memo.get(norm);
    if (hit) return hit;
    let result: { key: string; status: WordStatus };
    const direct = this.status.has(norm) ? norm : this.formToKey.get(norm);
    if (direct) result = { key: direct, status: this.statusOf(direct) };
    else {
      const known = lemmaCandidates(norm).find((c) => this.status.has(c));
      result = known ? { key: known, status: this.statusOf(known) } : { key: lemmaOf(norm), status: 'new' };
    }
    this.memo.set(norm, result);
    return result;
  }
}
