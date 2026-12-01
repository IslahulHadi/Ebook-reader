import { flattenWhitespace } from './normalize';

export interface Span {
  start: number;
  end: number;
}

const ABBREVIATIONS = /\b(?:Mr|Mrs|Ms|Mx|Dr|St|Mt|Jr|Sr|Prof|Capt|Col|Gen|Lt|Sgt|Rev|Hon|vs|etc|e\.g|i\.e|No|Vol|Ch|pp|cf|approx)\.\s*$/;
const INITIAL = /(?:^|\s)\p{Lu}\.\s*$/u;

let sentenceSegmenter: Intl.Segmenter | null = null;

/** Sentence spans of a block of text, with fixes for abbreviations and initials. */
export function sentenceSpans(text: string): Span[] {
  sentenceSegmenter ??= new Intl.Segmenter('en', { granularity: 'sentence' });
  const flat = flattenWhitespace(text);
  const raw: Span[] = [];
  for (const seg of sentenceSegmenter.segment(flat)) {
    raw.push({ start: seg.index, end: seg.index + seg.segment.length });
  }
  const merged: Span[] = [];
  for (const span of raw) {
    const prev = merged[merged.length - 1];
    if (prev) {
      const prevText = flat.slice(prev.start, prev.end);
      if (ABBREVIATIONS.test(prevText) || INITIAL.test(prevText)) {
        prev.end = span.end;
        continue;
      }
    }
    merged.push({ ...span });
  }
  // Trim surrounding spaces so the spans can be shown directly.
  return merged
    .map((s) => {
      let { start, end } = s;
      while (start < end && /\s/.test(flat[start])) start++;
      while (end > start && /\s/.test(flat[end - 1])) end--;
      return { start, end };
    })
    .filter((s) => s.end > s.start);
}

/** The sentence containing `offset` (or the nearest one). */
export function sentenceAt(text: string, offset: number): Span {
  const spans = sentenceSpans(text);
  if (spans.length === 0) return { start: 0, end: text.length };
  for (const s of spans) if (offset < s.end) return s;
  return spans[spans.length - 1];
}

/** Sentence text with line breaks turned into spaces (same length, so offsets stay valid). */
export function sentenceText(text: string, span: Span): string {
  return flattenWhitespace(text.slice(span.start, span.end));
}
