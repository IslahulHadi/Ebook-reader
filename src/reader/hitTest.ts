import { tokenAt } from '../text/tokenize';
import { sentenceAt, type Span } from '../text/sentences';
import type { Block, BlockIndex } from './blockIndex';

export interface WordHit {
  block: Block;
  tokenIndex: number;
  start: number;
  end: number;
  sentence: Span;
}

function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  if (typeof document.caretPositionFromPoint === 'function') {
    const p = document.caretPositionFromPoint(x, y);
    return p ? { node: p.offsetNode, offset: p.offset } : null;
  }
  const r = (document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null }).caretRangeFromPoint?.(x, y);
  return r ? { node: r.startContainer, offset: r.startOffset } : null;
}

/**
 * The word under a point. The caret APIs also answer for clicks in margins or between lines,
 * so the hit is accepted only if the point lies inside the word's own boxes.
 */
export function wordAtPoint(index: BlockIndex, x: number, y: number): WordHit | null {
  const caret = caretAt(x, y);
  if (!caret) return null;
  const loc = index.locate(caret.node, caret.offset);
  if (!loc) return null;
  const tokens = index.tokens(loc.block);
  const candidates = [tokenAt(tokens, loc.offset), tokenAt(tokens, Math.max(0, loc.offset - 1))];
  for (const ti of candidates) {
    if (ti < 0) continue;
    const t = tokens[ti];
    const range = index.liveRange(loc.block, t.start, t.end);
    if (!range) continue;
    const pad = 2;
    for (const rect of Array.from(range.getClientRects())) {
      if (x >= rect.left - pad && x <= rect.right + pad && y >= rect.top - pad && y <= rect.bottom + pad) {
        return { block: loc.block, tokenIndex: ti, start: t.start, end: t.end, sentence: sentenceAt(loc.block.text, t.start) };
      }
    }
  }
  return null;
}
