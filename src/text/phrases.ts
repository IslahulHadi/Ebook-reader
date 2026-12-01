import { lemmaCandidates } from './lemma';
import type { Token } from './tokenize';

export interface PhraseMatch {
  key: string;
  /** Token index range [from, to] inclusive. */
  from: number;
  to: number;
}

/**
 * Index of saved phrases by first word, for matching inside a block.
 * Each phrase key is a space-separated sequence whose first word is a base form.
 */
export class PhraseIndex {
  private byFirst = new Map<string, string[][]>();

  constructor(phraseKeys: Iterable<string>) {
    for (const key of phraseKeys) {
      const words = key.split(' ').filter(Boolean);
      if (words.length < 2) continue;
      const list = this.byFirst.get(words[0]) ?? [];
      list.push(words);
      this.byFirst.set(words[0], list);
    }
  }

  get size(): number {
    return this.byFirst.size;
  }

  /** Contiguous matches. The first word matches any base form; later words match the surface or a base form. */
  match(tokens: Token[]): PhraseMatch[] {
    if (this.byFirst.size === 0) return [];
    const out: PhraseMatch[] = [];
    for (let i = 0; i < tokens.length; i++) {
      for (const cand of lemmaCandidates(tokens[i].norm)) {
        const phrases = this.byFirst.get(cand);
        if (!phrases) continue;
        for (const words of phrases) {
          if (i + words.length > tokens.length) continue;
          let ok = true;
          for (let k = 1; k < words.length; k++) {
            const t = tokens[i + k];
            if (t.norm !== words[k] && !lemmaCandidates(t.norm).includes(words[k])) {
              ok = false;
              break;
            }
          }
          if (ok) out.push({ key: words.join(' '), from: i, to: i + words.length - 1 });
        }
      }
    }
    return out;
  }
}
