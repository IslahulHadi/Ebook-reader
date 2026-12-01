import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { BlockIndex } from '../../src/reader/blockIndex';
import { wordAtPoint } from '../../src/reader/hitTest';
import { readSelection } from '../../src/reader/selection';
import { Highlighter } from '../../src/reader/highlighter';
import { VocabSnapshot } from '../../src/reader/vocab';
import { wordTarget, selectionTarget } from '../../src/reader/target';
import { loadLemmatizer } from '../../src/text/lemma';
import type { Term } from '../../src/db/schema';

let host: HTMLDivElement;

beforeAll(async () => {
  await loadLemmatizer();
});

function mount(html: string): BlockIndex {
  host = document.createElement('div');
  host.style.cssText = 'font: 20px/1.6 serif; width: 600px; padding: 20px';
  host.innerHTML = html;
  document.body.append(host);
  return new BlockIndex(host);
}

afterEach(() => {
  host?.remove();
  CSS.highlights.clear();
});

function term(key: string, status: Term['status'], forms: string[] = [], kind: Term['kind'] = 'word'): Term {
  return { key, kind, status, forms, meaningId: '', definitionEn: '', ipa: '', audioUrl: '', note: '', createdAt: 0, updatedAt: 0 };
}

function centerOf(index: BlockIndex, blockIdx: number, start: number, end: number) {
  const r = index.liveRange(index.blocks[blockIdx], start, end)!.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

describe('BlockIndex', () => {
  it('keeps words split by inline tags whole, and separates footnote markers and nested blocks', () => {
    const index = mount('<p><span>T</span>he man ran<sup>1</sup> home.</p><ul><li>Outer <ul><li>inner</li></ul> tail</li></ul>');
    expect(index.blocks.map((b) => b.text)).toEqual(['The man ran 1 home.', 'Outer  tail', 'inner']);
    expect(index.tokens(index.blocks[0]).map((t) => t.text)).toEqual(['The', 'man', 'ran', '1', 'home']);
    // Offsets map back to the DOM across the inline span.
    expect(index.liveRange(index.blocks[0], 0, 3)!.toString()).toBe('The');
  });
});

describe('clicking words', () => {
  it('finds the word under the pointer, including a drop-cap word, and ignores the margin', () => {
    const index = mount('<p><span>T</span>he old man ran to the station. He did not want to give up.</p>');
    const block = index.blocks[0];
    const ran = block.text.indexOf('ran');
    const p = centerOf(index, 0, ran, ran + 3);
    const hit = wordAtPoint(index, p.x, p.y)!;
    expect(block.text.slice(hit.start, hit.end)).toBe('ran');
    expect(block.text.slice(hit.sentence.start, hit.sentence.end)).toBe('The old man ran to the station.');

    const the = centerOf(index, 0, 0, 3);
    const hitThe = wordAtPoint(index, the.x, the.y)!;
    expect(block.text.slice(hitThe.start, hitThe.end)).toBe('The');

    const rect = host.getBoundingClientRect();
    expect(wordAtPoint(index, rect.right - 2, rect.bottom - 2)).toBeNull();
  });

  it('builds a word target with its base form', () => {
    const index = mount('<p>The children were running fast.</p>');
    const text = index.blocks[0].text;
    const i = text.indexOf('running');
    const p = centerOf(index, 0, i, i + 7);
    const t = wordTarget(index, new VocabSnapshot([]), wordAtPoint(index, p.x, p.y)!);
    expect(t).toMatchObject({ kind: 'word', surface: 'running', key: 'run', status: 'new' });
    expect(t.sentence.slice(t.targetStart, t.targetEnd)).toBe('running');
  });

  it('uses the previous word to pick the noun reading', () => {
    const index = mount('<p>Mr. Brown saw the leaves falling. She leaves now.</p>');
    const text = index.blocks[0].text;
    const pick = (at: number) => {
      const p = centerOf(index, 0, at, at + 6);
      return wordTarget(index, new VocabSnapshot([]), wordAtPoint(index, p.x, p.y)!).key;
    };
    expect(pick(text.indexOf('leaves'))).toBe('leaf');
    expect(pick(text.lastIndexOf('leaves'))).toBe('leave');
  });
});

describe('selecting text', () => {
  function select(index: BlockIndex, start: number, end: number) {
    const r = index.liveRange(index.blocks[0], start, end)!;
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(r);
    return readSelection(index, sel);
  }

  it('snaps a partial selection to whole words and recognises a phrase', () => {
    const index = mount('<p>She gave up on the idea quickly.</p>');
    const text = index.blocks[0].text;
    const sel = select(index, text.indexOf('ave'), text.indexOf('up') + 1)!;
    expect(sel).toMatchObject({ kind: 'phrase', text: 'gave up' });
    const t = selectionTarget(index, new VocabSnapshot([]), sel);
    expect(t).toMatchObject({ key: 'give up', kind: 'phrase' });
    expect(t.sentence).toBe('She gave up on the idea quickly.');
  });

  it('treats a longer selection as a passage', () => {
    const index = mount('<p>He ran home. Then he slept for a very long time indeed.</p>');
    const text = index.blocks[0].text;
    const sel = select(index, 0, text.length)!;
    expect(sel.kind).toBe('passage');
    expect(sel.text).toBe(text);
  });
});

describe('Highlighter', () => {
  it('colours new and learning words, follows saved forms and base forms, and repaints on change', async () => {
    const index = mount('<p>The man ran to the station and gave up.</p>');
    const vocab = new VocabSnapshot([term('the', 'known'), term('man', 'known'), term('run', 'learning', ['ran']), term('give up', 'learning', [], 'phrase')]);
    const h = new Highlighter(index, vocab, { highlightNew: true, highlightLearning: true });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const words = (name: string) => [...(CSS.highlights.get(name) ?? [])].map((r) => {
      const range = document.createRange();
      range.setStart(r.startContainer, r.startOffset);
      range.setEnd(r.endContainer, r.endOffset);
      return range.toString();
    });
    expect(words('w-learning')).toEqual(['ran']);
    expect(words('w-new').sort()).toEqual(['and', 'gave', 'station', 'to', 'up'].sort());
    expect(words('p-learning')).toEqual(['gave up']);

    h.update(new VocabSnapshot([term('run', 'known', ['ran'])]), { highlightNew: false, highlightLearning: true });
    expect(words('w-learning')).toEqual([]);
    expect(words('w-new')).toEqual([]);
    h.destroy();
    expect(CSS.highlights.has('w-new')).toBe(false);
  });

  it('handles a long chapter quickly', async () => {
    const para = '<p>' + 'The quick brown fox jumps over the lazy dog while running home. '.repeat(30) + '</p>';
    const t0 = performance.now();
    const index = mount(para.repeat(150)); // ~30,000 words
    const h = new Highlighter(index, new VocabSnapshot([]), { highlightNew: true, highlightLearning: true });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const elapsed = performance.now() - t0;
    expect(index.blocks.length).toBe(150);
    // Only blocks near the viewport are painted.
    expect(CSS.highlights.get('w-new')!.size).toBeLessThan(150 * 390);
    expect(elapsed).toBeLessThan(3000);
    h.destroy();
  });
});
