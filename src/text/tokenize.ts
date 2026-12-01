import { normalizeToken } from './normalize';

export interface Token {
  start: number;
  end: number;
  /** Surface text as it appears in the book. */
  text: string;
  /** Normalised form (lower-case, no possessive). */
  norm: string;
}

let wordSegmenter: Intl.Segmenter | null = null;

function segmenter(): Intl.Segmenter {
  wordSegmenter ??= new Intl.Segmenter('en', { granularity: 'word' });
  return wordSegmenter;
}

/** Word-like tokens with offsets into `text`. */
export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  for (const seg of segmenter().segment(text)) {
    if (!seg.isWordLike) continue;
    const norm = normalizeToken(seg.segment);
    if (!norm) continue;
    out.push({ start: seg.index, end: seg.index + seg.segment.length, text: seg.segment, norm });
  }
  return out;
}

/** Index of the token covering `offset`, preferring the token that starts at or before it. */
export function tokenAt(tokens: Token[], offset: number): number {
  let lo = 0;
  let hi = tokens.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = tokens[mid];
    if (offset < t.start) hi = mid - 1;
    else if (offset >= t.end) lo = mid + 1;
    else return mid;
  }
  // The caret sits just after a word (common when clicking its right half).
  if (hi >= 0 && tokens[hi].end === offset) return hi;
  return -1;
}
