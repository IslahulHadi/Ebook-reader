import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/schema';
import { useSettings, updateSettings } from '../db/settings';
import { markKnownBulk, undoBulk } from '../db/terms';
import { openBookArchive } from '../epub/import';
import { loadChapter } from '../epub/chapter';
import type { Archive } from '../epub/archive';
import { isLearnableToken } from '../text/normalize';
import { PhraseIndex } from '../text/phrases';
import { sentenceSpans } from '../text/sentences';
import { href } from '../app/router';
import { BlockIndex } from './blockIndex';
import { Highlighter, highlightSupported } from './highlighter';
import { wordAtPoint } from './hitTest';
import { readSelection } from './selection';
import { selectionTarget, wordTarget, type LookupTarget } from './target';
import { VocabSnapshot } from './vocab';
import { LookupPanel } from './LookupPanel';

const TOOLBAR_HEIGHT = 48;

interface PendingScroll {
  blockIndex?: number;
  charOffset?: number;
  fragment?: string;
}

export function ReaderScreen({ bookId }: { bookId: string }) {
  const book = useLiveQuery(() => db.books.get(bookId), [bookId], null);
  const settings = useSettings();
  const terms = useLiveQuery(() => db.terms.toArray(), [], []);
  const vocab = useMemo(() => new VocabSnapshot(terms), [terms]);

  const [archive, setArchive] = useState<Archive | null>(null);
  const [spineIndex, setSpineIndex] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [chapterError, setChapterError] = useState('');
  const [target, setTarget] = useState<LookupTarget | null>(null);
  const [tocOpen, setTocOpen] = useState(false);
  const [undo, setUndo] = useState<{ keys: string[]; count: number } | null>(null);
  const [chapterVersion, setChapterVersion] = useState(0);

  const contentRef = useRef<HTMLDivElement>(null);
  const indexRef = useRef<BlockIndex | null>(null);
  const highlighterRef = useRef<Highlighter | null>(null);
  const pendingScroll = useRef<PendingScroll | null>(null);
  const vocabRef = useRef(vocab);
  vocabRef.current = vocab;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  // The live book row changes identity on every update (e.g. lastOpenedAt); effects use this ref instead.
  const bookRef = useRef(book);
  bookRef.current = book;
  const bookReady = book != null;

  // Open the book and restore the last position.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const a = await openBookArchive(bookId);
        const p = await db.progress.get(bookId);
        await db.books.update(bookId, { lastOpenedAt: Date.now() });
        if (cancelled) return;
        pendingScroll.current = p ? { blockIndex: p.blockIndex, charOffset: p.charOffset } : null;
        setArchive(a);
        setSpineIndex(p?.spineIndex ?? 0);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Buku tidak bisa dibuka.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bookId]);

  // Render the current chapter.
  useEffect(() => {
    const container = contentRef.current;
    const book = bookRef.current;
    if (!archive || !book || spineIndex === null || !container) return;
    const item = book.spine[spineIndex];
    if (!item) return;
    let blobUrls: string[] = [];
    setChapterError('');
    setTarget(null);
    try {
      const chapter = loadChapter(archive, item.href);
      blobUrls = chapter.blobUrls;
      container.replaceChildren(chapter.fragment);
    } catch (e) {
      container.replaceChildren();
      setChapterError(e instanceof Error ? e.message : 'Bab ini tidak bisa ditampilkan.');
      return;
    }
    const index = new BlockIndex(container);
    indexRef.current = index;
    if (highlightSupported()) {
      highlighterRef.current = new Highlighter(index, vocabRef.current, settingsRef.current);
    }
    setChapterVersion((v) => v + 1);

    // Scroll to the saved position, a link target, or the top.
    const pending = pendingScroll.current;
    pendingScroll.current = null;
    requestAnimationFrame(() => {
      if (pending?.fragment) {
        const el = container.querySelector(`[data-eid="${CSS.escape(pending.fragment)}"]`);
        if (el) {
          window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - TOOLBAR_HEIGHT - 8 });
          return;
        }
      }
      if (pending?.blockIndex !== undefined) {
        const block = index.blocks[Math.min(pending.blockIndex, index.blocks.length - 1)];
        if (block) {
          const r = pending.charOffset ? index.liveRange(block, pending.charOffset, Math.min(block.text.length, pending.charOffset + 1)) : null;
          const top = (r?.getBoundingClientRect().top ?? block.el.getBoundingClientRect().top) + window.scrollY - TOOLBAR_HEIGHT - 8;
          window.scrollTo({ top: Math.max(0, top) });
          return;
        }
      }
      window.scrollTo({ top: 0 });
    });

    return () => {
      highlighterRef.current?.destroy();
      highlighterRef.current = null;
      indexRef.current = null;
      blobUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [archive, bookReady, spineIndex]);

  // Recolour when the vocabulary or highlight settings change.
  useEffect(() => {
    highlighterRef.current?.update(vocab, { highlightNew: settings.highlightNew, highlightLearning: settings.highlightLearning });
  }, [vocab, settings.highlightNew, settings.highlightLearning, chapterVersion]);

  // Mark the word being looked up.
  useEffect(() => {
    const index = indexRef.current;
    const hl = highlighterRef.current;
    if (!hl || !index) return;
    if (!target) hl.setActive(null);
    else hl.setActive(index.blocks[target.blockIndex] ?? null, target.start, target.end);
  }, [target, chapterVersion]);

  // Save the reading position (block + character offset at the top of the screen).
  useEffect(() => {
    if (!bookReady || spineIndex === null) return;
    let timer = 0;
    const save = () => {
      const index = indexRef.current;
      const container = contentRef.current;
      const book = bookRef.current;
      if (!index || !container || !book) return;
      const rect = container.getBoundingClientRect();
      let blockIndex: number;
      let charOffset = 0;
      const caret = document.caretPositionFromPoint?.(rect.left + 4, TOOLBAR_HEIGHT + 12);
      const loc = caret ? index.locate(caret.offsetNode, caret.offset) : null;
      if (loc) {
        blockIndex = loc.block.index;
        charOffset = loc.offset;
      } else {
        const first = index.blocks.find((b) => b.el.getBoundingClientRect().bottom > TOOLBAR_HEIGHT);
        blockIndex = first?.index ?? 0;
      }
      const scrollable = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const within = Math.min(1, window.scrollY / scrollable);
      const percent = Math.min(1, (spineIndex + within) / Math.max(1, book.spine.length));
      void db.progress.put({ bookId, spineIndex, blockIndex, charOffset, percent, updatedAt: Date.now() });
    };
    const onScroll = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(save, 400);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    const initial = window.setTimeout(save, 800);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.clearTimeout(timer);
      window.clearTimeout(initial);
    };
  }, [bookReady, bookId, spineIndex, chapterVersion]);

  const goToChapter = useCallback((i: number, scroll: PendingScroll | null = null) => {
    pendingScroll.current = scroll;
    setSpineIndex(i);
    setTocOpen(false);
  }, []);

  const goToHref = useCallback(
    (target: string) => {
      if (!book) return;
      const [path, fragment] = target.split('#');
      const i = book.spine.findIndex((s) => s.href === path || s.href.toLowerCase() === path.toLowerCase());
      if (i < 0) return;
      if (i === spineIndex && fragment) {
        const el = contentRef.current?.querySelector(`[data-eid="${CSS.escape(fragment)}"]`);
        if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - TOOLBAR_HEIGHT - 8 });
        setTocOpen(false);
        return;
      }
      goToChapter(i, fragment ? { fragment } : null);
    },
    [book, spineIndex, goToChapter],
  );

  function onContentClick(e: React.MouseEvent) {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) return;
    const link = (e.target as Element).closest('[data-href],[data-ext]');
    if (link) {
      const internal = link.getAttribute('data-href');
      const external = link.getAttribute('data-ext');
      if (internal) goToHref(internal);
      else if (external && confirm(`Buka tautan luar?\n${external}`)) window.open(external, '_blank', 'noopener,noreferrer');
      return;
    }
    const index = indexRef.current;
    if (!index) return;
    const hit = wordAtPoint(index, e.clientX, e.clientY);
    if (hit) setTarget(wordTarget(index, vocabRef.current, hit));
  }

  function onContentMouseUp() {
    const index = indexRef.current;
    if (!index) return;
    const sel = readSelection(index, window.getSelection());
    if (sel) setTarget(selectionTarget(index, vocabRef.current, sel));
  }

  /** Sentences in this chapter that contain the term (for "examples from your reading"). */
  const chapterExamples = useCallback(
    (key: string, kind: 'word' | 'phrase'): string[] => {
      const index = indexRef.current;
      if (!index) return [];
      const out: string[] = [];
      const phraseIndex = kind === 'phrase' ? new PhraseIndex([key]) : null;
      for (const block of index.blocks) {
        const tokens = index.tokens(block);
        let at = -1;
        if (phraseIndex) {
          const m = phraseIndex.match(tokens)[0];
          if (m) at = tokens[m.from].start;
        } else {
          const t = tokens.find((tok) => vocabRef.current.resolve(tok.norm).key === key);
          if (t) at = t.start;
        }
        if (at < 0) continue;
        const span = sentenceSpans(block.text).find((s) => at < s.end);
        if (span) {
          const s = block.text.slice(span.start, span.end);
          if (s.length <= 300 && !out.includes(s)) out.push(s);
        }
        if (out.length >= 4) break;
      }
      return out;
    },
    // Recompute after the chapter or vocabulary changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chapterVersion, vocab],
  );

  async function markChapterKnown() {
    const index = indexRef.current;
    if (!index) return;
    const words = new Map<string, { key: string; form: string }>();
    for (const block of index.blocks) {
      for (const t of index.tokens(block)) {
        if (!isLearnableToken(t.norm)) continue;
        const r = vocab.resolve(t.norm);
        if (r.status === 'new' && !words.has(t.norm)) words.set(t.norm, { key: r.key, form: t.norm });
      }
    }
    if (words.size === 0) return;
    if (!confirm(`Tandai ${new Set([...words.values()].map((w) => w.key)).size} kata yang masih "baru" di bab ini sebagai sudah tahu?`)) return;
    const keys = await markKnownBulk([...words.values()]);
    setUndo({ keys, count: keys.length });
  }

  if (error) {
    return (
      <div className="mx-auto max-w-xl p-8">
        <p className="mb-4 text-red-700" role="alert">
          {error}
        </p>
        <a href="#/" className="underline">
          Kembali ke rak buku
        </a>
      </div>
    );
  }

  const spineLen = book?.spine.length ?? 0;
  const panelOpen = target !== null;

  return (
    <div className={`min-h-screen ${panelOpen ? 'lg:pr-[400px]' : ''}`}>
      <header className="fixed inset-x-0 top-0 z-40 flex h-12 items-center gap-2 border-b border-line bg-bg/95 px-3 backdrop-blur">
        <a href={href({ name: 'library' })} className="rounded px-2 py-1 text-sm hover:bg-soft" aria-label="Kembali ke rak buku">
          ← Rak
        </a>
        <button type="button" onClick={() => setTocOpen((o) => !o)} className="rounded px-2 py-1 text-sm hover:bg-soft">
          Daftar isi
        </button>
        <p className="min-w-0 flex-1 truncate text-center text-sm font-medium" title={book?.title}>
          {book?.title}
          {spineLen > 0 && spineIndex !== null && <span className="ml-2 text-xs text-muted">bagian {spineIndex + 1}/{spineLen}</span>}
        </p>
        <button type="button" onClick={() => void updateSettings({ fontSize: Math.max(14, settings.fontSize - 1) })} className="rounded px-2 py-1 text-sm hover:bg-soft" aria-label="Perkecil huruf">
          A−
        </button>
        <button type="button" onClick={() => void updateSettings({ fontSize: Math.min(32, settings.fontSize + 1) })} className="rounded px-2 py-1 text-base hover:bg-soft" aria-label="Perbesar huruf">
          A+
        </button>
        <button
          type="button"
          onClick={() => void updateSettings({ highlightNew: !settings.highlightNew })}
          className="rounded px-2 py-1 text-sm hover:bg-soft"
          title="Tampilkan/sembunyikan warna kata baru"
        >
          {settings.highlightNew ? 'Warna: on' : 'Warna: off'}
        </button>
      </header>

      {tocOpen && book && (
        <nav aria-label="Daftar isi" className="fixed top-12 bottom-0 left-0 z-30 w-80 overflow-y-auto border-r border-line bg-panel p-3 shadow-xl">
          <ul>
            {book.toc.map((t, i) => (
              <li key={`${t.href}-${i}`}>
                <button type="button" onClick={() => goToHref(t.href)} className="w-full rounded px-2 py-1 text-left text-sm hover:bg-soft" style={{ paddingLeft: `${0.5 + t.depth}rem` }}>
                  {t.label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}

      <main className="mx-auto max-w-2xl px-5 pt-20 pb-24">
        {!highlightSupported() && <p className="mb-4 rounded border border-line p-2 text-sm text-muted">Browser ini tidak mendukung pewarnaan kata. Gunakan Chrome atau Edge versi terbaru.</p>}
        {chapterError && (
          <p role="alert" className="mb-4 rounded border border-red-300 p-3 text-sm text-red-700">
            {chapterError}
          </p>
        )}
        <div
          ref={contentRef}
          lang="en"
          className="book-content"
          data-testid="book-content"
          style={{ fontSize: `${settings.fontSize}px`, lineHeight: settings.lineHeight }}
          onClick={onContentClick}
          onMouseUp={onContentMouseUp}
        />
        {!archive && !error && <p className="text-muted">Membuka buku…</p>}

        {spineIndex !== null && spineLen > 0 && (
          <div className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-6">
            <button type="button" disabled={spineIndex <= 0} onClick={() => goToChapter(spineIndex - 1)} className="rounded border border-line px-3 py-2 text-sm hover:bg-soft">
              ← Sebelumnya
            </button>
            <button type="button" onClick={() => void markChapterKnown()} className="rounded px-3 py-2 text-sm text-muted hover:bg-soft" title="Semua kata yang masih biru di bab ini dianggap sudah tahu">
              Selesai bab: sisa kata baru = sudah tahu
            </button>
            <button type="button" disabled={spineIndex >= spineLen - 1} onClick={() => goToChapter(spineIndex + 1)} className="rounded border border-line px-3 py-2 text-sm hover:bg-soft">
              Berikutnya →
            </button>
          </div>
        )}
      </main>

      {undo && (
        <div role="status" className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-line bg-panel px-4 py-2 text-sm shadow-lg">
          {undo.count} kata ditandai sudah tahu.
          <button
            type="button"
            className="font-semibold underline"
            onClick={async () => {
              await undoBulk(undo.keys);
              setUndo(null);
            }}
          >
            Batalkan
          </button>
          <button type="button" className="text-muted" onClick={() => setUndo(null)} aria-label="Tutup">
            ×
          </button>
        </div>
      )}

      {target && book && (
        <LookupPanel target={target} bookId={bookId} bookTitle={book.title} chapterExamples={chapterExamples} onClose={() => setTarget(null)} />
      )}
    </div>
  );
}
