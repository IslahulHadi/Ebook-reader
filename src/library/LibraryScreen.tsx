import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Book } from '../db/schema';
import { deleteBook, importEpub } from '../epub/import';
import { EpubError } from '../epub/archive';
import { useSettings } from '../db/settings';
import { countDue } from '../srs/queue';
import { hashString } from '../text/normalize';
import { Button } from '../app/ui';
import { href, navigate } from '../app/router';

type Filter = 'forYou' | 'reading' | 'new' | 'finished';

const FILTERS: { id: Filter; label: string; icon: ReactNode }[] = [
  { id: 'forYou', label: 'Untukmu', icon: <SparkIcon /> },
  { id: 'reading', label: 'Sedang dibaca', icon: <FlameIcon /> },
  { id: 'new', label: 'Baru ditambahkan', icon: <ListIcon /> },
  { id: 'finished', label: 'Selesai', icon: <CheckIcon /> },
];

/** Cover colours for books without a cover image (and for the empty-shelf collage). */
const PALETTE = [
  ['#f3d9c6', '#c2410c'],
  ['#d7e6f5', '#1d4ed8'],
  ['#dbeee0', '#15803d'],
  ['#f6dbe6', '#be185d'],
  ['#ede4f7', '#6d28d9'],
  ['#f5ecd0', '#a16207'],
  ['#e5e7eb', '#374151'],
  ['#fde2d4', '#ea580c'],
];

function paletteFor(seed: string) {
  return PALETTE[parseInt(hashString(seed), 36) % PALETTE.length];
}

function useObjectUrl(blob: Blob | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return setUrl(null);
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

/** A book cover with a subtle spine shadow, or a typeset placeholder in the book's colour. */
function Cover({ book, className = '' }: { book: Pick<Book, 'id' | 'title' | 'author' | 'cover'>; className?: string }) {
  const url = useObjectUrl(book.cover);
  const [bg, ink] = paletteFor(book.id);
  return (
    <div className={`relative aspect-[2/3] overflow-hidden rounded-[6px] shadow-[0_8px_18px_-8px_rgba(0,0,0,0.35)] ring-1 ring-black/5 ${className}`}>
      {url ? (
        <img src={url} alt="" className="h-full w-full object-cover" draggable={false} />
      ) : (
        <div className="flex h-full w-full flex-col justify-between p-[9%]" style={{ background: bg, color: ink }}>
          <p className="line-clamp-4 font-serif text-[clamp(0.6rem,1.2vw,0.95rem)] leading-tight font-bold">{book.title}</p>
          <p className="line-clamp-2 text-[0.6rem] font-semibold tracking-wide uppercase opacity-80">{book.author}</p>
        </div>
      )}
      {/* spine */}
      <div className="pointer-events-none absolute inset-y-0 left-0 w-[6%] bg-gradient-to-r from-black/20 to-transparent" />
    </div>
  );
}

/** Tilted wall of covers, faded at the bottom, like books spread on a table. */
function CoverCollage({ books }: { books: Book[] }) {
  const items = useMemo(() => {
    const real = books.slice(0, 12).map((b) => ({ id: b.id, title: b.title, author: b.author, cover: b.cover }));
    const fillers = ['Short Stories', 'The Old Man', 'Little Words', 'A Year of Reading', 'Classics', 'Small Habits', 'The Long Way', 'Notes', 'Poems', 'Letters', 'Tales', 'Essays'];
    let i = 0;
    while (real.length < 12) {
      const title = fillers[i++ % fillers.length];
      real.push({ id: `filler-${i}`, title, author: '', cover: undefined });
    }
    return real;
  }, [books]);
  return (
    <div aria-hidden="true" className="fade-bottom pointer-events-none relative h-56 overflow-hidden sm:h-72 lg:h-[22rem]">
      <div className="absolute top-[-22%] left-1/2 grid w-[min(36rem,118%)] -translate-x-1/2 -rotate-[14deg] grid-cols-4 gap-3 sm:gap-4">
        {items.map((b, i) => (
          <div key={b.id} className={i % 4 === 1 ? 'translate-y-8' : i % 4 === 2 ? 'translate-y-3' : i % 4 === 3 ? 'translate-y-12' : ''}>
            <Cover book={b} className="opacity-90" />
          </div>
        ))}
      </div>
    </div>
  );
}

function BookCard({ book, percent, onRemove }: { book: Book; percent: number; onRemove: () => void }) {
  const pct = Math.round(percent * 100);
  return (
    <li className="group w-32 shrink-0 sm:w-36">
      <a href={href({ name: 'read', bookId: book.id })} className="block transition-transform duration-200 group-hover:-translate-y-1">
        <Cover book={book} />
        <p className="mt-2.5 line-clamp-2 text-sm leading-snug font-semibold">{book.title}</p>
        <p className="mt-0.5 line-clamp-1 text-[13px] text-muted">{book.author || '—'}</p>
      </a>
      <div className="mt-1.5 flex items-center gap-2">
        <div className="h-1 flex-1 overflow-hidden rounded-full bg-soft" title={`${pct}% dibaca`} aria-label={`${pct}% dibaca`}>
          <div className="h-1 rounded-full bg-brand" style={{ width: `${pct}%` }} />
        </div>
        <span className="text-[11px] text-muted tabular-nums">{pct}%</span>
      </div>
      <button
        type="button"
        onClick={onRemove}
        className="mt-1 text-xs text-muted opacity-0 group-hover:opacity-100 hover:text-red-700 focus:opacity-100 [@media(hover:none)]:opacity-100"
      >
        Hapus
      </button>
    </li>
  );
}

function Shelf({ title, children, count }: { title: string; children: ReactNode; count?: number }) {
  return (
    <section className="mt-8">
      <h2 className="mb-3 flex items-center gap-1 text-[15px] font-medium text-muted">
        {title}
        {count !== undefined && <span className="text-muted/70">· {count}</span>}
        <ChevronIcon />
      </h2>
      {children}
    </section>
  );
}

export function LibraryScreen() {
  const settings = useSettings();
  const books = useLiveQuery(() => db.books.orderBy('lastOpenedAt').reverse().toArray(), [], undefined);
  const progress = useLiveQuery(async () => new Map((await db.progress.toArray()).map((p) => [p.bookId, p.percent])), [], new Map<string, number>());
  const learning = useLiveQuery(() => db.terms.where('status').equals('learning').count(), [], 0);
  const due = useLiveQuery(() => countDue(new Date(), settings.newCardsPerDay), [settings.newCardsPerDay], 0);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('forYou');
  const inputRef = useRef<HTMLInputElement>(null);

  async function handleFiles(files: FileList | File[]) {
    const list = Array.from(files).filter((f) => /\.epub$/i.test(f.name) || f.type === 'application/epub+zip');
    if (list.length === 0) {
      setMessage({ kind: 'error', text: 'Pilih file berformat .epub.' });
      return;
    }
    setBusy(true);
    setMessage(null);
    const done: string[] = [];
    const failed: string[] = [];
    let lastId = '';
    for (const file of list) {
      try {
        const r = await importEpub(file);
        lastId = r.bookId;
        done.push(r.alreadyExisted ? `${r.title} (sudah ada)` : r.title);
      } catch (e) {
        failed.push(`${file.name}: ${e instanceof EpubError ? e.message : 'gagal dibuka.'}`);
      }
    }
    setBusy(false);
    // Ask the browser not to evict the library when disk space runs low.
    navigator.storage?.persist?.().catch(() => {});
    if (failed.length) setMessage({ kind: 'error', text: [...failed, ...(done.length ? [`Berhasil: ${done.join(', ')}`] : [])].join('\n') });
    else if (list.length === 1 && lastId) navigate({ name: 'read', bookId: lastId });
    else setMessage({ kind: 'ok', text: `Ditambahkan: ${done.join(', ')}` });
  }

  async function remove(book: Book) {
    if (!confirm(`Hapus "${book.title}" dari rak? Kata dan kalimat yang sudah kamu simpan tetap ada.`)) return;
    await deleteBook(book.id);
  }

  const pct = (b: Book) => progress.get(b.id) ?? 0;
  const q = query.trim().toLowerCase();
  const matching = (books ?? []).filter((b) => !q || b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q));
  const filtered = (() => {
    switch (filter) {
      case 'reading':
        return matching.filter((b) => pct(b) > 0 && pct(b) < 0.98);
      case 'new':
        return [...matching].sort((a, b) => b.addedAt - a.addedAt);
      case 'finished':
        return matching.filter((b) => pct(b) >= 0.98);
      default:
        return matching;
    }
  })();
  const continueReading = filter === 'forYou' && !q ? (books ?? []).filter((b) => pct(b) > 0 && pct(b) < 0.98).slice(0, 8) : [];

  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      accept=".epub,application/epub+zip"
      multiple
      hidden
      data-testid="import-input"
      onChange={(e) => {
        if (e.target.files) void handleFiles(e.target.files);
        e.target.value = '';
      }}
    />
  );

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void handleFiles(e.dataTransfer.files);
      }}
      className={`relative ${dragging ? 'rounded-3xl outline-2 outline-offset-8 outline-brand outline-dashed' : ''}`}
    >
      {fileInput}

      {/* Hero: covers on top on phones, beside the text on wide screens. */}
      <div className="grid items-end gap-2 lg:grid-cols-[1.05fr_1fr] lg:gap-10">
        <div className="order-2 lg:order-1 lg:pb-6">
          <p className="text-[15px] font-medium text-brand">Baca santai, ingat lebih lama</p>
          <h1 className="mt-1 text-[2.1rem] leading-[1.1] font-bold tracking-tight sm:text-5xl">Buku apa yang mau kamu baca?</h1>
          <p className="mt-3 max-w-md text-[15px] leading-relaxed text-muted">
            Ubah buku bahasa Inggris jadi pelajaran kosakata yang benar-benar menempel. Klik kata untuk artinya, lalu latih lewat kartu.
          </p>
        </div>
        <div className="order-1 lg:order-2">
          <CoverCollage books={books ?? []} />
        </div>
      </div>

      {/* Search + add */}
      <div className="mt-5 flex items-center gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-soft px-4 py-3 text-muted shadow-[inset_0_0_0_1px_var(--line)] focus-within:shadow-[inset_0_0_0_2px_var(--brand)]">
          <SearchIcon />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari judul atau penulis"
            aria-label="Cari judul atau penulis"
            className="min-w-0 flex-1 bg-transparent text-[15px] text-fg outline-none placeholder:text-muted"
          />
        </label>
        <Button variant="primary" className="shrink-0 py-3" disabled={busy} onClick={() => inputRef.current?.click()}>
          <PlusIcon /> <span className="hidden sm:inline">{busy ? 'Mengimpor…' : 'Tambah EPUB'}</span>
          <span className="sm:hidden">{busy ? '…' : 'EPUB'}</span>
        </Button>
      </div>

      {/* Filter chips */}
      <div className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0" role="tablist" aria-label="Saring buku">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-medium transition ${
              filter === f.id ? 'bg-ink text-ink-fg' : 'bg-soft text-muted hover:text-fg'
            }`}
          >
            {f.icon}
            {f.label}
          </button>
        ))}
      </div>

      {message && (
        <p role="alert" className={`mt-4 rounded-2xl border p-3 text-sm whitespace-pre-line ${message.kind === 'error' ? 'border-red-300 text-red-700' : 'border-line'}`}>
          {message.text}
        </p>
      )}

      {/* Today's practice */}
      {(learning > 0 || due > 0) && (
        <a href={href({ name: 'review' })} className="mt-6 flex items-center gap-4 rounded-2xl bg-brand-soft p-4 transition hover:brightness-[0.98]">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand text-white">
            <CardsIcon />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{due > 0 ? `${due} kartu siap dilatih` : 'Latihan hari ini selesai'}</p>
            <p className="text-sm text-muted">{learning} kata sedang kamu pelajari</p>
          </div>
          {due > 0 && <span className="rounded-full bg-ink px-4 py-2 text-sm font-medium text-ink-fg">Latihan</span>}
        </a>
      )}

      {books === undefined ? null : books.length === 0 ? (
        <div className="mt-8 rounded-3xl border-2 border-dashed border-line p-10 text-center">
          <p className="text-lg font-semibold">Rak bukumu masih kosong</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted">Tarik file .epub ke sini, atau tambahkan dari laptopmu. Buku disimpan hanya di perangkat ini.</p>
          <Button variant="primary" className="mt-5" onClick={() => inputRef.current?.click()}>
            <PlusIcon /> Tambah EPUB pertama
          </Button>
        </div>
      ) : (
        <>
          {continueReading.length > 0 && (
            <Shelf title="Lanjutkan membaca">
              <ul className="no-scrollbar -mx-4 flex gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
                {continueReading.map((b) => (
                  <BookCard key={b.id} book={b} percent={pct(b)} onRemove={() => void remove(b)} />
                ))}
              </ul>
            </Shelf>
          )}
          <Shelf title={q ? 'Hasil pencarian' : filter === 'forYou' ? 'Semua buku' : FILTERS.find((f) => f.id === filter)!.label} count={filtered.length}>
            {filtered.length === 0 ? (
              <p className="text-sm text-muted">Tidak ada buku di sini.</p>
            ) : (
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-x-5 gap-y-6 sm:grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]">
                {filtered.map((b) => (
                  <BookCard key={b.id} book={b} percent={pct(b)} onRemove={() => void remove(b)} />
                ))}
              </ul>
            )}
          </Shelf>
        </>
      )}
    </div>
  );
}

// ---- icons (inline, 16px) ----------------------------------------------------

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}
function SearchIcon() {
  return (
    <Svg>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </Svg>
  );
}
function PlusIcon() {
  return (
    <Svg>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  );
}
function SparkIcon() {
  return (
    <Svg>
      <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" />
    </Svg>
  );
}
function FlameIcon() {
  return (
    <Svg>
      <path d="M12 3c1 3 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-1-5 1-8.5Z" />
    </Svg>
  );
}
function ListIcon() {
  return (
    <Svg>
      <path d="M4 6h10M4 12h16M4 18h12" />
    </Svg>
  );
}
function CheckIcon() {
  return (
    <Svg>
      <path d="m5 12 4.5 4.5L19 7" />
    </Svg>
  );
}
function ChevronIcon() {
  return (
    <Svg>
      <path d="m9 6 6 6-6 6" />
    </Svg>
  );
}
function CardsIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="7" width="13" height="13" rx="2" />
      <path d="M8 4h10a2 2 0 0 1 2 2v10" />
    </svg>
  );
}
