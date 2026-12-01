import { lemmaCandidates, lemmaInContext, phraseLemma } from '../text/lemma';
import { normalizePhrase } from '../text/normalize';
import { sentenceAt, type Span } from '../text/sentences';
import type { Block, BlockIndex } from './blockIndex';
import type { WordHit } from './hitTest';
import type { TextSelection } from './selection';
import type { VocabSnapshot, WordStatus } from './vocab';

/** What the lookup panel shows: a word, a phrase or a passage, with its sentence. */
export interface LookupTarget {
  kind: 'word' | 'phrase' | 'passage';
  /** Text as it appears in the book. */
  surface: string;
  /** Term key (base form). Empty for passages. */
  key: string;
  status: WordStatus;
  /** Lookup candidates, most likely first. */
  candidates: string[];
  sentence: string;
  /** Target offsets inside `sentence`. */
  targetStart: number;
  targetEnd: number;
  blockIndex: number;
  start: number;
  end: number;
}

function sentenceFor(block: Block, span: Span) {
  return block.text.slice(span.start, span.end);
}

export function wordTarget(index: BlockIndex, vocab: VocabSnapshot, hit: WordHit): LookupTarget {
  const tokens = index.tokens(hit.block);
  const t = tokens[hit.tokenIndex];
  const resolved = vocab.resolve(t.norm);
  const { status } = resolved;
  // For a word not saved yet, the previous word helps pick between readings ("the leaves" -> "leaf").
  const prev = hit.tokenIndex > 0 && tokens[hit.tokenIndex - 1].end >= t.start - 1 ? tokens[hit.tokenIndex - 1].text : undefined;
  const key = status === 'new' ? lemmaInContext(t.norm, prev) : resolved.key;
  const candidates = [key, ...lemmaCandidates(t.norm)].filter((c, i, all) => c && all.indexOf(c) === i);
  return {
    kind: 'word',
    surface: t.text,
    key,
    status,
    candidates,
    sentence: sentenceFor(hit.block, hit.sentence),
    targetStart: t.start - hit.sentence.start,
    targetEnd: t.end - hit.sentence.start,
    blockIndex: hit.block.index,
    start: t.start,
    end: t.end,
  };
}

export function selectionTarget(index: BlockIndex, vocab: VocabSnapshot, sel: TextSelection): LookupTarget {
  const block = sel.block;
  if (sel.kind === 'phrase') {
    const tokens = index.tokens(block).slice(sel.fromToken, sel.toToken + 1);
    const key = phraseLemma(tokens.map((t) => t.text));
    const surfaceKey = normalizePhrase(sel.text);
    const span = sentenceAt(block.text, sel.start);
    // Prefer an already saved spelling of this phrase.
    const saved = [key, surfaceKey].find((k) => vocab.statusOf(k) !== 'new') ?? key;
    // "pick it up" -> also try "pick up".
    const withoutMiddle = tokens.length === 3 ? phraseLemma([tokens[0].text, tokens[2].text]) : '';
    return {
      kind: 'phrase',
      surface: sel.text,
      key: saved,
      status: vocab.statusOf(saved),
      candidates: [saved, key, surfaceKey, withoutMiddle].filter((c, i, all) => c && all.indexOf(c) === i),
      sentence: sentenceFor(block, span),
      targetStart: sel.start - span.start,
      targetEnd: sel.end - span.start,
      blockIndex: block.index,
      start: sel.start,
      end: sel.end,
    };
  }
  return {
    kind: 'passage',
    surface: sel.text,
    key: '',
    status: 'new',
    candidates: [],
    sentence: sel.text,
    targetStart: 0,
    targetEnd: sel.text.length,
    blockIndex: block.index,
    start: sel.start,
    end: sel.end,
  };
}
