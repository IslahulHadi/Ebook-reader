import { sentenceAt } from '../text/sentences';
import type { Block, BlockIndex } from './blockIndex';
import type { WordHit } from './hitTest';

export const MAX_PHRASE_WORDS = 6;
export const MAX_PASSAGE_CHARS = 1000;

export interface TextSelection {
  kind: 'phrase' | 'passage';
  block: Block;
  start: number;
  end: number;
  /** Token index range for phrases. */
  fromToken: number;
  toToken: number;
  text: string;
}

/**
 * Turn the browser selection into a phrase (up to 6 words, no sentence end inside) or a passage.
 * Selections are snapped to whole words and limited to one block.
 */
export function readSelection(index: BlockIndex, sel: Selection | null): TextSelection | null {
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  const a = index.locate(range.startContainer, range.startOffset) ?? firstTextIn(index, range.startContainer, range.startOffset);
  const b = index.locate(range.endContainer, range.endOffset);
  if (!a) return null;
  const block = a.block;
  let end = b && b.block === block ? b.offset : block.text.length;
  let start = a.offset;
  if (end <= start) return null;

  const tokens = index.tokens(block);
  const inside = tokens.map((t, i) => ({ t, i })).filter(({ t }) => t.end > start && t.start < end);
  if (inside.length === 0) return null;
  const first = inside[0];
  const last = inside[inside.length - 1];
  // Snap to whole words; keep closing punctuation only if the user selected it.
  start = first.t.start;
  const tail = block.text.slice(last.t.end, Math.max(end, last.t.end));
  end = last.t.end + (/^[.!?…"'”’)]+/.exec(tail)?.[0].length ?? 0);

  const text = block.text.slice(start, end).trim();
  const between = block.text.slice(first.t.start, last.t.end);
  const isPhrase = inside.length <= MAX_PHRASE_WORDS && !/[.!?;:…]/.test(between);
  if (isPhrase && inside.length >= 2) {
    return { kind: 'phrase', block, start: first.t.start, end: last.t.end, fromToken: first.i, toToken: last.i, text: between };
  }
  if (inside.length === 1) return null; // a single word is handled by the click
  const clippedEnd = Math.min(end, start + MAX_PASSAGE_CHARS);
  return { kind: 'passage', block, start, end: clippedEnd, fromToken: first.i, toToken: last.i, text: block.text.slice(start, clippedEnd).trim() || text };
}

/**
 * A selection of exactly one word, as a word hit. Phones select a word with a long press,
 * and no click follows, so the word is looked up from the selection instead.
 */
export function selectedWord(index: BlockIndex, sel: Selection | null): WordHit | null {
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  const a = index.locate(range.startContainer, range.startOffset);
  const b = index.locate(range.endContainer, range.endOffset);
  if (!a || !b || a.block !== b.block) return null;
  const inside = index
    .tokens(a.block)
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => t.end > a.offset && t.start < b.offset);
  if (inside.length !== 1) return null;
  const { t, i } = inside[0];
  return { block: a.block, tokenIndex: i, start: t.start, end: t.end, sentence: sentenceAt(a.block.text, t.start) };
}

function firstTextIn(index: BlockIndex, node: Node, offset: number) {
  const child = node.childNodes[offset] ?? node;
  const walker = document.createTreeWalker(child, NodeFilter.SHOW_TEXT);
  const t = walker.nextNode();
  return t ? index.locate(t, 0) : null;
}

/** Sentence around a phrase selection, for context. */
export function selectionSentence(sel: TextSelection) {
  return sentenceAt(sel.block.text, sel.start);
}
