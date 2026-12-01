import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Term, type TermStatus } from '../db/schema';
import { deleteTerm, setTermStatus, updateTerm } from '../db/terms';
import { useSettings } from '../db/settings';
import { playWord } from '../audio/speak';
import { SpeakerIcon } from '../app/ui';

const FILTERS: { id: 'all' | TermStatus; label: string }[] = [
  { id: 'learning', label: 'Belajar' },
  { id: 'known', label: 'Sudah tahu' },
  { id: 'ignored', label: 'Diabaikan' },
  { id: 'all', label: 'Semua' },
];

const STATUS_LABEL: Record<TermStatus, string> = { learning: 'Belajar', known: 'Sudah tahu', ignored: 'Diabaikan' };

function Row({ term }: { term: Term }) {
  const settings = useSettings();
  const [open, setOpen] = useState(false);
  const contexts = useLiveQuery(() => (open ? db.contexts.where('termKey').equals(term.key).toArray() : []), [open, term.key], []);
  return (
    <li className="border-b border-line py-2">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void playWord(term.key, term.audioUrl, { voiceURI: settings.voiceURI, rate: settings.speechRate })} className="rounded p-1 text-muted hover:bg-soft" aria-label={`Dengarkan ${term.key}`}>
          <SpeakerIcon />
        </button>
        <button type="button" onClick={() => setOpen((o) => !o)} className="min-w-28 text-left font-serif text-lg font-semibold hover:underline">
          {term.key}
        </button>
        <input
          key={term.meaningId}
          defaultValue={term.meaningId}
          onBlur={(e) => e.target.value.trim() !== term.meaningId && void updateTerm(term.key, { meaningId: e.target.value.trim() })}
          placeholder="arti…"
          aria-label={`Arti ${term.key}`}
          className="min-w-40 flex-1 rounded border border-transparent bg-transparent px-2 py-1 hover:border-line focus:border-line"
        />
        <select
          value={term.status}
          aria-label={`Status ${term.key}`}
          onChange={(e) => void setTermStatus({ key: term.key, kind: term.kind, surface: term.key, status: e.target.value as TermStatus })}
          className="rounded border border-line bg-bg px-2 py-1 text-sm"
        >
          {(Object.keys(STATUS_LABEL) as TermStatus[]).map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => confirm(`Hapus "${term.key}" beserta kalimat dan kartunya?`) && void deleteTerm(term.key)}
          className="rounded px-2 py-1 text-xs text-muted hover:bg-soft hover:text-red-700"
        >
          Hapus
        </button>
      </div>
      {open && (
        <div className="mt-2 ml-9 space-y-2 text-sm">
          {term.forms.length > 0 && <p className="text-muted">Bentuk yang ditemui: {term.forms.join(', ')}</p>}
          {term.definitionEn && <p className="italic">{term.definitionEn}</p>}
          {contexts.length === 0 && <p className="text-muted">Belum ada kalimat tersimpan.</p>}
          {contexts.map((c) => (
            <p key={c.id} className="font-serif">
              {c.sentence.slice(0, c.targetStart)}
              <mark className="rounded bg-yellow-200 px-0.5 text-black">{c.sentence.slice(c.targetStart, c.targetEnd)}</mark>
              {c.sentence.slice(c.targetEnd)} <span className="font-sans text-xs text-muted">— {c.bookTitle}</span>
            </p>
          ))}
        </div>
      )}
    </li>
  );
}

export function VocabScreen() {
  const terms = useLiveQuery(() => db.terms.orderBy('updatedAt').reverse().toArray(), [], undefined);
  const [filter, setFilter] = useState<'all' | TermStatus>('learning');
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(200);

  const counts = useMemo(() => {
    const c = { learning: 0, known: 0, ignored: 0, all: 0 };
    for (const t of terms ?? []) {
      c[t.status]++;
      c.all++;
    }
    return c;
  }, [terms]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (terms ?? []).filter(
      (t) => (filter === 'all' || t.status === filter) && (!q || t.key.includes(q) || t.meaningId.toLowerCase().includes(q) || t.forms.some((f) => f.includes(q))),
    );
  }, [terms, filter, query]);

  return (
    <div>
      <h1 className="mb-1 text-2xl font-bold">Kosakata</h1>
      <p className="mb-4 text-sm text-muted">
        {counts.learning} sedang dipelajari · {counts.known} sudah tahu · {counts.ignored} diabaikan
      </p>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            className={`rounded-full px-3 py-1 text-sm ${filter === f.id ? 'bg-accent text-accent-fg' : 'bg-soft hover:bg-line'}`}
          >
            {f.label} ({counts[f.id]})
          </button>
        ))}
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cari kata atau arti…" aria-label="Cari" className="ml-auto rounded border border-line bg-bg px-3 py-1.5 text-sm" />
      </div>
      {terms && shown.length === 0 && <p className="text-muted">Tidak ada kata di sini.</p>}
      <ul>
        {shown.slice(0, limit).map((t) => (
          <Row key={t.key} term={t} />
        ))}
      </ul>
      {shown.length > limit && (
        <button type="button" className="mt-4 text-sm underline" onClick={() => setLimit((l) => l + 200)}>
          Tampilkan lebih banyak ({shown.length - limit} lagi)
        </button>
      )}
    </div>
  );
}
