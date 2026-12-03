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
import { sentenceAt, sentenceSpans } from '../text/sentences';
import { href } from '../app/router';
import { BlockIndex } from './blockIndex';
import { Highlighter, highlightSupported } from './highlighter';
import { wordAtPoint } from './hitTest';
import { readSelection, selectedWord } from './selection';
import { selectionTarget, wordTarget, type LookupTarget } from './target';
import { VocabSnapshot } from './vocab';
import { LookupPanel } from './LookupPanel';

const TOOLBAR_HEIGHT = 48;

interface PendingScroll {
  blockIndex?: number;
  charOffset?: number;
  fragment?: string;
  /** Open at the end of the part (going back with the left arrow). */
  end?: boolean;
  /** Coming back to the book: show where the reader stopped. */
  resume?: { percent: number };
}

/** Where the reader stopped last time, shown for a moment after coming back. */
interface ResumeMark {
  top: number;
  height: number;
  percent: number;
}

/** Phones show the lookup panel as a sheet over the lower half of the screen. */
const PHONE_QUERY = '(max-width: 639px)';

function isTyping(el: EventTarget | null) {
  const e = el as HTMLElement | null;
  return !!e && (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT' || e.isContentEditable);
}

/** Bottom of the readable area: the top of the lookup sheet on phones, else the window bottom. */
function visibleBottom() {
  const panel = document.querySelector('[data-testid="lookup-panel"]');
  const r = panel?.getBoundingClientRect();
  return r && r.left < 1 && r.top > TOOLBAR_HEIGHT ? r.top : window.innerHeight;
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
  const [resumeMark, setResumeMark] = useState<ResumeMark | null>(null);

  const contentRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  /** The position restored on opening; saved unchanged until the reader scrolls (see the save effect). */
  const restoredAt = useRef<{ y: number; blockIndex: number; charOffset: number } | null>(null);
  /** How the last press on the text was made: "mouse", "touch" or "pen". */
  const lastPointer = useRef("mouse");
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
        // At the very start of the book there is nothing to point out.
        const resumed = p && (p.spineIndex > 0 || p.blockIndex > 0 || p.charOffset > 0);
        pendingScroll.current = p ? { blockIndex: p.blockIndex, charOffset: p.charOffset, resume: resumed ? { percent: p.percent } : undefined } : null;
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
    setResumeMark(null);
    restoredAt.current = null;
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
    // Done right away (reading a position forces layout): waiting for the next frame could take a second
    // while the book is still loading, and the late jump would undo a page turn or a tap made meanwhile.
    const pending = pendingScroll.current;
    pendingScroll.current = null;
    (() => {
      if (pending?.end) {
        window.scrollTo({ top: document.documentElement.scrollHeight });
        return;
      }
      if (pending?.fragment) {
        const el = container.querySelector(`[data-eid="${CSS.escape(pending.fragment)}"]`);
        if (el) {
          window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - TOOLBAR_HEIGHT - 8 });
          return;
        }
      }
      if (pending?.blockIndex !== undefined) {
        const block = index.blocks[Math.min(pending.blockIndex, index.blocks.length - 1)];
        if (block && pending.resume) {
          // Coming back: put the sentence where the reader stopped at the top and mark it.
          const span = sentenceAt(block.text, Math.min(pending.charOffset ?? 0, Math.max(0, block.text.length - 1)));
          const range = block.text ? index.liveRange(block, span.start, span.end) : null;
          const rects = range ? Array.from(range.getClientRects()) : [];
          const top = (rects[0]?.top ?? block.el.getBoundingClientRect().top) + window.scrollY - TOOLBAR_HEIGHT - 8;
          window.scrollTo({ top: Math.max(0, top) });
          restoredAt.current = { y: window.scrollY, blockIndex: block.index, charOffset: pending.charOffset ?? 0 };
          const main = mainRef.current?.getBoundingClientRect();
          if (range && rects.length && main) {
            const first = range.getClientRects()[0];
            const last = range.getClientRects()[rects.length - 1];
            if (highlightSupported()) CSS.highlights.set('last-read', new Highlight(range));
            setResumeMark({ top: first.top - main.top, height: last.bottom - first.top, percent: pending.resume.percent });
          }
          return;
        }
        if (block) {
          const r = pending.charOffset ? index.liveRange(block, pending.charOffset, Math.min(block.text.length, pending.charOffset + 1)) : null;
          const top = (r?.getBoundingClientRect().top ?? block.el.getBoundingClientRect().top) + window.scrollY - TOOLBAR_HEIGHT - 8;
          window.scrollTo({ top: Math.max(0, top) });
          return;
        }
      }
      window.scrollTo({ top: 0 });
    })();

    return () => {
      highlighterRef.current?.destroy();
      highlighterRef.current = null;
      if (highlightSupported()) CSS.highlights.delete('last-read');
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

  // Phones: keep the word in the upper half, above the sheet, so it can be read together with its meaning.
  useEffect(() => {
    const index = indexRef.current;
    const block = target && index?.blocks[target.blockIndex];
    if (!block || !window.matchMedia(PHONE_QUERY).matches) return;
    const rect = index.liveRange(block, target.start, target.end)?.getBoundingClientRect();
    if (!rect) return;
    const sheetTop = window.innerHeight / 2;
    if (rect.top >= TOOLBAR_HEIGHT + 8 && rect.bottom <= sheetTop - 16) return;
    const wanted = TOOLBAR_HEIGHT + (sheetTop - TOOLBAR_HEIGHT) * 0.4;
    window.scrollBy({ top: rect.top - wanted, behavior: 'smooth' });
  }, [target]);

  // The "you stopped here" mark goes away after a while, once the reader has moved on, or when they tap a word.
  useEffect(() => {
    if (!resumeMark) return;
    const startY = window.scrollY;
    const clear = () => setResumeMark(null);
    const onScroll = () => {
      if (Math.abs(window.scrollY - startY) > window.innerHeight * 0.8) clear();
    };
    const timer = window.setTimeout(clear, 12_000);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
      if (highlightSupported()) CSS.highlights.delete('last-read');
    };
  }, [resumeMark]);

  useEffect(() => {
    if (target) setResumeMark(null);
  }, [target]);

  // Phones and tablets: a long press selects text and no mouseup follows, so read the selection once
  // the reader stops moving its handles. One word opens the word, several words the phrase or sentence.
  useEffect(() => {
    let timer = 0;
    let last = '';
    function onSelectionChange() {
      if (lastPointer.current === 'mouse') return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const index = indexRef.current;
        const sel = window.getSelection();
        if (!index || !sel || sel.isCollapsed || !contentRef.current?.contains(sel.anchorNode)) {
          last = '';
          return;
        }
        const phrase = readSelection(index, sel);
        const word = phrase ? null : selectedWord(index, sel);
        const next = phrase ? selectionTarget(index, vocabRef.current, phrase) : word ? wordTarget(index, vocabRef.current, word) : null;
        if (!next) return;
        const id = `${next.blockIndex}:${next.start}:${next.end}`;
        if (id === last) return;
        last = id;
        setTarget(next);
      }, 450);
    }
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      window.clearTimeout(timer);
    };
  }, []);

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
      const restored = restoredAt.current;
      if (restored && Math.abs(window.scrollY - restored.y) < 4) {
        // Not moved since coming back: keep the saved spot. Reading it again from the screen would give the
        // start of the line, which may belong to the sentence before, and the spot would creep back each visit.
        blockIndex = restored.blockIndex;
        charOffset = restored.charOffset;
      } else if (loc) {
        restoredAt.current = null;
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

  // Arrow keys turn the page: one screen at a time, then on to the next (or previous) part.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.defaultPrevented || isTyping(e.target)) return;
      const book = bookRef.current;
      if (!book || spineIndex === null) return;
      e.preventDefault();
      // Keep two lines from the previous screen so the reader does not lose their place.
      const step = Math.max(120, visibleBottom() - TOOLBAR_HEIGHT - 2.2 * settingsRef.current.fontSize * settingsRef.current.lineHeight);
      const behavior: ScrollBehavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (e.key === 'ArrowRight') {
        if (window.scrollY < max - 2) window.scrollBy({ top: step, behavior });
        else if (spineIndex < book.spine.length - 1) goToChapter(spineIndex + 1);
      } else {
        if (window.scrollY > 2) window.scrollBy({ top: -step, behavior });
        else if (spineIndex > 0) goToChapter(spineIndex - 1, { end: true });
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [spineIndex, goToChapter]);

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
      <header className="fixed inset-x-0 top-0 z-40 flex h-12 items-center gap-1 border-b border-line bg-bg/95 px-2 whitespace-nowrap backdrop-blur sm:gap-2 sm:px-3">
        <a href={href({ name: 'library' })} className="rounded px-2 py-1 text-sm hover:bg-soft" aria-label="Kembali ke rak buku">
          ←<span className="hidden sm:inline"> Rak</span>
        </a>
        <button type="button" onClick={() => setTocOpen((o) => !o)} className="rounded px-2 py-1 text-sm hover:bg-soft" aria-label="Daftar isi">
          <span className="sm:hidden">Isi</span>
          <span className="hidden sm:inline">Daftar isi</span>
        </button>
        <p className="min-w-0 flex-1 truncate text-center text-sm font-medium" title={book?.title}>
          <span className="hidden sm:inline">{book?.title}</span>
          {spineLen > 0 && spineIndex !== null && (
            <span className="text-xs text-muted sm:ml-2">
              <span className="hidden sm:inline">bagian </span>
              {spineIndex + 1}/{spineLen}
            </span>
          )}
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
          className="flex items-center gap-1.5 rounded px-2 py-1 text-sm hover:bg-soft"
          title="Tampilkan/sembunyikan warna kata baru"
          aria-label="Warna kata baru"
          aria-pressed={settings.highlightNew}
        >
          <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${settings.highlightNew ? 'bg-[var(--new-bg)] ring-1 ring-muted/50' : 'border border-muted'}`} />
          <span className="hidden sm:inline">Warna</span>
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

      {/* On phones the sheet covers the lower half: extra room lets the last lines scroll above it. */}
      <main ref={mainRef} className={`relative mx-auto max-w-2xl px-5 pt-20 pb-24 ${panelOpen ? 'max-sm:pb-[60dvh]' : ''}`}>
        {resumeMark && (
          <div
            aria-hidden="true"
            data-testid="resume-mark"
            className="resume-mark pointer-events-none absolute left-1.5 w-1 rounded-full bg-brand sm:-left-3"
            style={{ top: resumeMark.top, height: resumeMark.height }}
          />
        )}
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
          onPointerDown={(e) => {
            lastPointer.current = e.pointerType;
          }}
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
            <p className="hidden w-full text-center text-xs text-muted sm:block">
              Tekan <kbd className="rounded border border-line px-1">←</kbd> <kbd className="rounded border border-line px-1">→</kbd> untuk pindah halaman
            </p>
          </div>
        )}
      </main>

      {resumeMark && !undo && (
        <div
          role="status"
          data-testid="resume-note"
          className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-ink px-4 py-3 text-sm text-ink-fg shadow-lg"
        >
          <span aria-hidden="true" className="h-8 w-1 shrink-0 rounded-full bg-brand" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Terakhir kamu baca di sini</span>
            <span className="block text-xs opacity-75">
              Bagian {(spineIndex ?? 0) + 1} dari {spineLen} · {Math.round(resumeMark.percent * 100)}% buku
            </span>
          </span>
          <button type="button" onClick={() => setResumeMark(null)} className="rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-current/40 hover:opacity-80">
            Oke
          </button>
        </div>
      )}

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
