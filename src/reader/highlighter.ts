import { isLearnableToken } from '../text/normalize';
import type { Block, BlockIndex } from './blockIndex';
import type { VocabSnapshot } from './vocab';

export interface HighlightOptions {
  highlightNew: boolean;
  highlightLearning: boolean;
}

const NAMES = { new: 'w-new', learning: 'w-learning', phrase: 'p-learning', active: 'w-active' } as const;

export function highlightSupported(): boolean {
  return typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';
}

/**
 * Colours words by status with the CSS Custom Highlight API: no extra elements in the text,
 * and only blocks near the viewport get ranges, so long chapters stay fast.
 */
export class Highlighter {
  private readonly sets = { new: new Highlight(), learning: new Highlight(), phrase: new Highlight(), active: new Highlight() };
  private readonly painted = new Map<Block, [Highlight, AbstractRange][]>();
  private readonly visible = new Set<Block>();
  private readonly observer: IntersectionObserver;
  private vocab: VocabSnapshot;
  private options: HighlightOptions;

  constructor(
    private readonly index: BlockIndex,
    vocab: VocabSnapshot,
    options: HighlightOptions,
  ) {
    this.vocab = vocab;
    this.options = options;
    this.sets.active.priority = 2;
    this.sets.phrase.priority = 1;
    CSS.highlights.set(NAMES.new, this.sets.new);
    CSS.highlights.set(NAMES.learning, this.sets.learning);
    CSS.highlights.set(NAMES.phrase, this.sets.phrase);
    CSS.highlights.set(NAMES.active, this.sets.active);
    const byEl = new Map(index.blocks.map((b) => [b.el, b]));
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const block = byEl.get(e.target);
          if (!block) continue;
          if (e.isIntersecting) {
            this.visible.add(block);
            this.paint(block);
          } else {
            this.visible.delete(block);
            this.unpaint(block);
          }
        }
      },
      { rootMargin: '120% 0px' },
    );
    for (const b of index.blocks) this.observer.observe(b.el);
  }

  update(vocab: VocabSnapshot, options: HighlightOptions): void {
    this.vocab = vocab;
    this.options = options;
    for (const b of this.visible) this.paint(b);
  }

  setActive(block: Block | null, start = 0, end = 0): void {
    this.sets.active.clear();
    if (!block) return;
    const r = this.index.range(block, start, end);
    if (r) this.sets.active.add(r);
  }

  private paint(block: Block): void {
    this.unpaint(block);
    const added: [Highlight, AbstractRange][] = [];
    const tokens = this.index.tokens(block);
    if (this.options.highlightNew || this.options.highlightLearning) {
      for (const t of tokens) {
        if (!isLearnableToken(t.norm)) continue;
        const { status } = this.vocab.resolve(t.norm);
        const set = status === 'new' && this.options.highlightNew ? this.sets.new : status === 'learning' && this.options.highlightLearning ? this.sets.learning : null;
        if (!set) continue;
        const r = this.index.range(block, t.start, t.end);
        if (r) {
          set.add(r);
          added.push([set, r]);
        }
      }
    }
    if (this.options.highlightLearning && this.vocab.phrases.size > 0) {
      for (const m of this.vocab.phrases.match(tokens)) {
        if (this.vocab.statusOf(m.key) !== 'learning') continue;
        const r = this.index.range(block, tokens[m.from].start, tokens[m.to].end);
        if (r) {
          this.sets.phrase.add(r);
          added.push([this.sets.phrase, r]);
        }
      }
    }
    this.painted.set(block, added);
  }

  private unpaint(block: Block): void {
    const list = this.painted.get(block);
    if (!list) return;
    for (const [set, r] of list) set.delete(r);
    this.painted.delete(block);
  }

  destroy(): void {
    this.observer.disconnect();
    for (const name of Object.values(NAMES)) CSS.highlights.delete(name);
    this.painted.clear();
    this.visible.clear();
  }
}
