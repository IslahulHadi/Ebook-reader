import { flattenWhitespace } from '../text/normalize';
import { tokenize, type Token } from '../text/tokenize';

const BLOCK_TAGS = new Set([
  'p', 'div', 'section', 'article', 'aside', 'header', 'footer', 'main', 'center',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'li', 'dt', 'dd',
  'td', 'th', 'caption', 'figcaption', 'figure', 'table', 'ul', 'ol', 'dl', 'body',
]);

/** Elements that separate words even though they are inline (footnote markers, line breaks, images). */
const SEPARATOR_TAGS = new Set(['br', 'sup', 'img', 'hr', 'rt']);

interface Segment {
  /** null for a virtual separator (a space inserted for <br>, <sup>, …). */
  node: Text | null;
  start: number;
  length: number;
}

export interface Block {
  index: number;
  el: Element;
  /** Text of the block; whitespace is flattened 1:1 so offsets map directly to DOM text. */
  text: string;
  segments: Segment[];
  tokens?: Token[];
}

/**
 * One string per leaf block, with a map back to DOM text nodes. Words split by inline tags
 * (drop caps like <span>T</span>he) stay one word because segmentation runs on the block string.
 */
export class BlockIndex {
  readonly blocks: Block[] = [];
  private readonly byNode = new WeakMap<Text, { block: Block; start: number }>();
  private readonly byElement = new WeakMap<Element, Block>();

  constructor(root: Element) {
    const blockOf = (node: Node): Element => {
      let el = node.parentElement;
      while (el && el !== root && !BLOCK_TAGS.has(el.localName)) el = el.parentElement;
      return el ?? root;
    };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let lastBlock: Block | null = null;
    const ensure = (el: Element): Block => {
      let b = this.byElement.get(el);
      if (!b) {
        b = { index: this.blocks.length, el, text: '', segments: [] };
        this.blocks.push(b);
        this.byElement.set(el, b);
      }
      return b;
    };
    const addSeparator = (b: Block) => {
      if (b.text.length > 0 && !b.text.endsWith(' ')) {
        b.segments.push({ node: null, start: b.text.length, length: 1 });
        b.text += ' ';
      }
    };
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === Node.ELEMENT_NODE) {
        const el = n as Element;
        if (SEPARATOR_TAGS.has(el.localName)) {
          const b = this.byElement.get(blockOf(el));
          if (b) addSeparator(b);
        }
        continue;
      }
      const t = n as Text;
      if (!t.data) continue;
      const b = ensure(blockOf(t));
      // Text resumes after a nested block (e.g. a list inside a list item): keep words apart.
      if (lastBlock && lastBlock !== b && b.text.length > 0) addSeparator(b);
      const start = b.text.length;
      b.segments.push({ node: t, start, length: t.data.length });
      b.text += flattenWhitespace(t.data);
      this.byNode.set(t, { block: b, start });
      lastBlock = b;
    }
    // Drop blocks with no visible text.
    const kept = this.blocks.filter((b) => b.text.trim().length > 0);
    this.blocks.length = 0;
    kept.forEach((b, i) => {
      b.index = i;
      this.blocks.push(b);
    });
  }

  tokens(block: Block): Token[] {
    block.tokens ??= tokenize(block.text);
    return block.tokens;
  }

  /** Block and offset for a DOM position inside a text node. */
  locate(node: Node, offset: number): { block: Block; offset: number } | null {
    if (node.nodeType !== Node.TEXT_NODE) return null;
    const hit = this.byNode.get(node as Text);
    if (!hit || !this.blocks.includes(hit.block)) return null;
    return { block: hit.block, offset: hit.start + Math.min(offset, (node as Text).data.length) };
  }

  /** DOM position for a block offset. Offsets inside a separator move to the next real text. */
  domPoint(block: Block, offset: number, preferEnd = false): { node: Text; offset: number } | null {
    const segs = block.segments;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const inside = preferEnd ? offset > s.start && offset <= s.start + s.length : offset >= s.start && offset < s.start + s.length;
      if (!inside) continue;
      if (s.node) return { node: s.node, offset: offset - s.start };
      // Separator: use the neighbouring text segment.
      const neighbour = preferEnd ? segs.slice(0, i).reverse().find((x) => x.node) : segs.slice(i + 1).find((x) => x.node);
      if (!neighbour?.node) return null;
      return preferEnd ? { node: neighbour.node, offset: neighbour.length } : { node: neighbour.node, offset: 0 };
    }
    const last = [...segs].reverse().find((x) => x.node);
    if (last?.node && offset >= block.text.length) return { node: last.node, offset: last.length };
    return null;
  }

  /** A StaticRange covering [start, end) of a block. */
  range(block: Block, start: number, end: number): StaticRange | null {
    const a = this.domPoint(block, start);
    const b = this.domPoint(block, end, true);
    if (!a || !b) return null;
    return new StaticRange({ startContainer: a.node, startOffset: a.offset, endContainer: b.node, endOffset: b.offset });
  }

  liveRange(block: Block, start: number, end: number): Range | null {
    const r = this.range(block, start, end);
    if (!r) return null;
    const live = document.createRange();
    live.setStart(r.startContainer, r.startOffset);
    live.setEnd(r.endContainer, r.endOffset);
    return live;
  }

  blockForElement(el: Element): Block | undefined {
    return this.byElement.get(el);
  }
}
