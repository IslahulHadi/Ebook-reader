import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type TermStatus } from '../db/schema';
import { deleteTerm, rekeyTerm, setTermStatus, updateTerm } from '../db/terms';
import { useSettings } from '../db/settings';
import { lookupDefinition, onlineExamples, translate } from '../lookup/pipeline';
import { failMessage, type DictEntry, type ExampleSentence, type Outcome, type Translation } from '../lookup/types';
import { localTranslatorStatus } from '../lookup/providers/browserTranslator';
import { explainWithAi, hasApiKey } from '../ai/explain';
import type { ExplainResult } from '../ai/provider';
import { playWord, speak } from '../audio/speak';
import { Button, SourceNote, SpeakerIcon } from '../app/ui';
import { href } from '../app/router';
import type { LookupTarget } from './target';

type Loadable<T> = { state: 'idle' } | { state: 'loading' } | { state: 'done'; value: T };

const STATUS_BUTTONS: { status: TermStatus; label: string; key: string; className: string }[] = [
  { status: 'learning', label: 'Belajar', key: '1', className: 'data-[on=true]:bg-yellow-300 data-[on=true]:text-black' },
  { status: 'known', label: 'Sudah tahu', key: '2', className: 'data-[on=true]:bg-green-600 data-[on=true]:text-white' },
  { status: 'ignored', label: 'Abaikan', key: 'X', className: 'data-[on=true]:bg-zinc-500 data-[on=true]:text-white' },
];

function Highlighted({ sentence, start, end }: { sentence: string; start: number; end: number }) {
  return (
    <>
      {sentence.slice(0, start)}
      <mark className="rounded bg-yellow-200 px-0.5 text-black">{sentence.slice(start, end)}</mark>
      {sentence.slice(end)}
    </>
  );
}

function Failure({ outcome, notFound }: { outcome: Outcome<unknown>; notFound?: string }) {
  if (outcome.ok || outcome.reason === 'aborted') return null;
  const text = outcome.reason === 'notFound' && notFound ? notFound : failMessage(outcome.reason, outcome.detail);
  return <p className="text-sm text-muted">{text}</p>;
}

function useAsync<T>(run: ((signal: AbortSignal) => Promise<T>) | null, deps: unknown[]): Loadable<T> {
  const [value, setValue] = useState<Loadable<T>>({ state: 'idle' });
  useEffect(() => {
    if (!run) {
      setValue({ state: 'idle' });
      return;
    }
    const ctrl = new AbortController();
    setValue({ state: 'loading' });
    run(ctrl.signal).then(
      (v) => {
        if (!ctrl.signal.aborted) setValue({ state: 'done', value: v });
      },
      () => {
        if (!ctrl.signal.aborted) setValue({ state: 'idle' });
      },
    );
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return value;
}

export interface LookupPanelProps {
  target: LookupTarget;
  bookId: string;
  bookTitle: string;
  chapterExamples: (key: string, kind: 'word' | 'phrase') => string[];
  onClose: () => void;
}

export function LookupPanel({ target, bookId, bookTitle, chapterExamples, onClose }: LookupPanelProps) {
  const settings = useSettings();
  const [keyOverride, setKeyOverride] = useState<string | null>(null);
  const key = keyOverride ?? target.key;
  const term = useLiveQuery(() => (key ? db.terms.get(key) : undefined), [key]);
  const contexts = useLiveQuery(() => (key ? db.contexts.where('termKey').equals(key).limit(5).toArray() : []), [key], []);
  const isPassage = target.kind === 'passage';
  const targetId = `${target.blockIndex}:${target.start}:${target.end}`;

  const [meaningDraft, setMeaningDraft] = useState('');
  const [editingKey, setEditingKey] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  const [wantSentenceTr, setWantSentenceTr] = useState(false);
  const [wantTatoeba, setWantTatoeba] = useState(false);
  const [aiRequest, setAiRequest] = useState(0);
  const [showAllSenses, setShowAllSenses] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  // Phones: the sheet opens at half height; pull it up (or tap the handle) for the full height.
  const [expanded, setExpanded] = useState(false);
  const [dragY, setDragY] = useState(0);
  const dragStart = useRef<number | null>(null);

  // Reset per target.
  useEffect(() => {
    setKeyOverride(null);
    setMeaningDraft('');
    setEditingKey(false);
    setWantSentenceTr(false);
    setWantTatoeba(false);
    setAiRequest(0);
    setShowAllSenses(false);
    setExpanded(false);
    panelRef.current?.scrollTo({ top: 0 });
    // Translate the sentence automatically when it is free (on-device translator).
    localTranslatorStatus().then((s) => {
      if (s === 'available') setWantSentenceTr(true);
    });
  }, [targetId]);

  const candidates = useMemo(() => (keyOverride ? [keyOverride, ...target.candidates] : target.candidates), [keyOverride, target.candidates]);

  const definition = useAsync<Outcome<DictEntry>>(isPassage ? null : (s) => lookupDefinition(candidates, s), [targetId, candidates.join('|')]);
  const wordTr = useAsync<Outcome<Translation>>(
    (s) => translate(isPassage ? target.surface : key, s, settings.myMemoryEmail),
    [targetId, key, isPassage],
  );
  const sentenceTr = useAsync<Outcome<Translation>>(
    !isPassage && wantSentenceTr ? (s) => translate(target.sentence, s, settings.myMemoryEmail) : null,
    [targetId, wantSentenceTr],
  );
  const tatoeba = useAsync<Outcome<ExampleSentence[]>>(
    wantTatoeba ? (s) => onlineExamples(key, [key, target.surface.toLowerCase(), ...(term?.forms ?? [])], s) : null,
    [targetId, wantTatoeba, key],
  );
  const ai = useAsync<ExplainResult>(
    aiRequest > 0 ? (s) => explainWithAi({ kind: target.kind, target: target.surface, sentence: target.sentence }, s) : null,
    [targetId, aiRequest],
  );

  const entry = definition.state === 'done' && definition.value.ok ? definition.value.data : null;
  const suggested = wordTr.state === 'done' && wordTr.value.ok ? wordTr.value.data : null;
  const meaning = term ? term.meaningId : meaningDraft || suggested?.text || '';
  const sentenceTranslation = sentenceTr.state === 'done' && sentenceTr.value.ok ? sentenceTr.value.data.text : '';
  const audioUrl = entry?.audioUrl || term?.audioUrl || '';
  const fromChapter = useMemo(
    () => (isPassage || !key ? [] : chapterExamples(key, target.kind === 'phrase' ? 'phrase' : 'word').filter((s) => s !== target.sentence)),
    [chapterExamples, key, target.kind, target.sentence, isPassage],
  );
  const savedSentences = (contexts ?? []).filter((c) => c.sentence !== target.sentence);

  async function saveStatus(status: TermStatus) {
    if (isPassage || !key) return;
    await setTermStatus({
      key,
      kind: target.kind === 'phrase' ? 'phrase' : 'word',
      surface: target.surface,
      status,
      context:
        status === 'learning'
          ? { bookId, bookTitle, sentence: target.sentence, targetStart: target.targetStart, targetEnd: target.targetEnd, sentenceTranslation }
          : undefined,
      details: {
        meaningId: meaning,
        definitionEn: entry?.meanings[0]?.senses[0]?.definition ?? '',
        ipa: entry?.phonetic ?? '',
        audioUrl: entry?.audioUrl ?? '',
      },
    });
  }

  async function saveMeaning(value: string) {
    if (term) await updateTerm(term.key, { meaningId: value });
    else setMeaningDraft(value);
  }

  async function applyKey() {
    const next = keyInput.trim().toLowerCase().replace(/\s+/g, ' ');
    setEditingKey(false);
    if (!next || next === key) return;
    if (term) setKeyOverride(await rekeyTerm(term.key, next));
    else setKeyOverride(next);
  }

  // Keyboard: 1 / 2 / X set the status, Esc closes.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') onClose();
      else if (!isPassage && e.key === '1') void saveStatus('learning');
      else if (!isPassage && e.key === '2') void saveStatus('known');
      else if (!isPassage && (e.key === 'x' || e.key === 'X')) void saveStatus('ignored');
      else return;
      e.preventDefault();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const status = term?.status ?? 'new';

  // Drag the handle: up opens the sheet fully, down shrinks it to half and then closes it; a tap toggles.
  function onHandleDown(e: React.PointerEvent) {
    dragStart.current = e.clientY;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone; the drag still works while the finger stays on the handle.
    }
  }
  function onHandleMove(e: React.PointerEvent) {
    if (dragStart.current === null) return;
    // Follow the finger downwards; upwards only a little, as a hint.
    const dy = e.clientY - dragStart.current;
    setDragY(dy > 0 ? dy : Math.max(dy, -40) / 2);
  }
  function onHandleUp(e: React.PointerEvent) {
    if (dragStart.current === null) return;
    const dy = e.clientY - dragStart.current;
    dragStart.current = null;
    setDragY(0);
    if (Math.abs(dy) < 6) setExpanded((x) => !x);
    else if (dy < -40) setExpanded(true);
    else if (dy > 80) {
      if (expanded) setExpanded(false);
      else onClose();
    }
  }

  return (
    <aside
      aria-label="Arti kata"
      data-testid="lookup-panel"
      data-expanded={expanded}
      style={dragY ? { transform: `translateY(${dragY}px)`, transition: 'none' } : undefined}
      className={`lookup-sheet fixed inset-x-0 bottom-0 z-40 flex flex-col rounded-t-3xl border-t border-line bg-panel shadow-[0_-8px_30px_rgba(0,0,0,0.12)] transition-[height,transform] duration-200 ease-out ${
        expanded ? 'h-[calc(100dvh-3.5rem)]' : 'h-[50dvh]'
      } sm:top-12 sm:left-auto sm:z-30 sm:h-auto sm:w-[400px] sm:rounded-none sm:border-t-0 sm:border-l sm:shadow-xl`}
    >
      <div
        className="flex shrink-0 cursor-grab touch-none justify-center pt-2.5 pb-1.5 sm:hidden"
        onPointerDown={onHandleDown}
        onPointerMove={onHandleMove}
        onPointerUp={onHandleUp}
        onPointerCancel={() => {
          dragStart.current = null;
          setDragY(0);
        }}
      >
        <button
          type="button"
          aria-label={expanded ? 'Kecilkan panel' : 'Besarkan panel'}
          aria-expanded={expanded}
          onClick={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setExpanded((x) => !x);
            }
          }}
          className="h-1.5 w-11 rounded-full bg-line"
        />
      </div>
      <div ref={panelRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-4">
      <div className="mb-3 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {isPassage ? (
            <p className="text-xs font-semibold tracking-wide text-muted uppercase">Kalimat / paragraf</p>
          ) : (
            <p className="text-xs font-semibold tracking-wide text-muted uppercase">{target.kind === 'phrase' ? 'Frasa' : 'Kata'}</p>
          )}
          <h2 className={`font-serif font-bold break-words ${isPassage ? 'text-base' : 'text-2xl'}`} data-testid="lookup-surface">
            {isPassage ? `${target.surface.slice(0, 160)}${target.surface.length > 160 ? '…' : ''}` : target.surface}
          </h2>
          {entry?.phonetic && <p className="text-sm text-muted">{entry.phonetic}</p>}
        </div>
        <button type="button" onClick={onClose} aria-label="Tutup" className="rounded p-1 text-xl leading-none text-muted hover:bg-soft">
          ×
        </button>
      </div>

      <div className="mb-3 flex flex-wrap gap-2">
        {!isPassage && (
          <Button onClick={() => void playWord(key || target.surface, audioUrl, { voiceURI: settings.voiceURI, rate: settings.speechRate })}>
            <SpeakerIcon /> {target.kind === 'phrase' ? 'Frasa' : 'Kata'}
          </Button>
        )}
        <Button onClick={() => void speak(target.sentence, { voiceURI: settings.voiceURI, rate: settings.speechRate })}>
          <SpeakerIcon /> {isPassage ? 'Dengarkan' : 'Kalimat'}
        </Button>
      </div>

      {!isPassage && (
        <>
          <div className="mb-2 text-sm">
            {editingKey ? (
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void applyKey();
                }}
              >
                <input autoFocus value={keyInput} onChange={(e) => setKeyInput(e.target.value)} className="min-w-0 flex-1 rounded border border-line bg-bg px-2 py-1" aria-label="Kata dasar" />
                <Button type="submit">Simpan</Button>
              </form>
            ) : (
              <p className="text-muted">
                Kata dasar: <strong className="text-fg">{key}</strong>{' '}
                <button
                  type="button"
                  className="ml-1 text-xs underline"
                  onClick={() => {
                    setKeyInput(key);
                    setEditingKey(true);
                  }}
                >
                  ubah
                </button>
              </p>
            )}
          </div>

          <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Status kata">
            {STATUS_BUTTONS.map((b) => (
              <button
                key={b.status}
                type="button"
                data-on={status === b.status}
                onClick={() => void saveStatus(b.status)}
                className={`rounded-md border border-line px-3 py-1.5 text-sm font-medium hover:bg-soft ${b.className}`}
              >
                {b.label} <kbd className="ml-1 text-xs opacity-60">{b.key}</kbd>
              </button>
            ))}
            {term && (
              <button type="button" onClick={() => void deleteTerm(term.key)} className="rounded-md px-2 py-1.5 text-xs text-muted hover:bg-soft" title="Jadikan kata baru lagi">
                Reset
              </button>
            )}
          </div>
        </>
      )}

      <section className="mb-4">
        <h3 className="mb-1 text-sm font-semibold">{isPassage ? 'Terjemahan' : 'Arti (Indonesia)'}</h3>
        {isPassage ? (
          wordTr.state === 'loading' ? (
            <p className="text-sm text-muted">Menerjemahkan…</p>
          ) : wordTr.state === 'done' ? (
            wordTr.value.ok ? (
              <>
                <p className="text-base" data-testid="passage-translation">{wordTr.value.data.text}</p>
                <SourceNote {...wordTr.value.source} />
              </>
            ) : (
              <Failure outcome={wordTr.value} />
            )
          ) : null
        ) : (
          <>
            <input
              key={`${targetId}|${term ? 'saved' : 'draft'}|${suggested?.text ?? ''}`}
              defaultValue={meaning}
              onBlur={(e) => void saveMeaning(e.target.value.trim())}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
              placeholder={wordTr.state === 'loading' ? 'Mencari terjemahan…' : 'Tulis arti sendiri'}
              className="w-full rounded border border-line bg-bg px-2 py-1.5"
              aria-label="Arti dalam bahasa Indonesia"
              data-testid="meaning-input"
            />
            {suggested && (
              <div className="mt-1 flex flex-wrap gap-1">
                {[suggested.text, ...suggested.alternatives].map((alt) => (
                  <button key={alt} type="button" onClick={() => void saveMeaning(alt)} className="rounded-full bg-soft px-2 py-0.5 text-xs hover:bg-line">
                    {alt}
                  </button>
                ))}
              </div>
            )}
            {wordTr.state === 'done' && !wordTr.value.ok && <Failure outcome={wordTr.value} />}
            {wordTr.state === 'done' && wordTr.value.ok && <SourceNote {...wordTr.value.source} />}
            <p className="mt-1 text-xs text-muted">Terjemahan per kata bisa salah konteks; cek terjemahan kalimat di bawah.</p>
          </>
        )}
      </section>

      {!isPassage && (
        <section className="mb-4">
          <h3 className="mb-1 text-sm font-semibold">Dalam kalimat</h3>
          <p className="font-serif leading-relaxed">
            <Highlighted sentence={target.sentence} start={target.targetStart} end={target.targetEnd} />
          </p>
          {sentenceTr.state === 'idle' && (
            <Button className="mt-2" onClick={() => setWantSentenceTr(true)}>
              Terjemahkan kalimat
            </Button>
          )}
          {sentenceTr.state === 'loading' && <p className="mt-1 text-sm text-muted">Menerjemahkan…</p>}
          {sentenceTr.state === 'done' &&
            (sentenceTr.value.ok ? (
              <>
                <p className="mt-1 text-sm" data-testid="sentence-translation">{sentenceTr.value.data.text}</p>
                <SourceNote {...sentenceTr.value.source} />
              </>
            ) : (
              <Failure outcome={sentenceTr.value} />
            ))}
        </section>
      )}

      {!isPassage && (
        <section className="mb-4">
          <h3 className="mb-1 text-sm font-semibold">Definisi (English)</h3>
          {definition.state === 'loading' && <p className="text-sm text-muted">Mencari di kamus…</p>}
          {definition.state === 'done' && !definition.value.ok && <Failure outcome={definition.value} />}
          {entry && definition.state === 'done' && definition.value.ok && (
            <div data-testid="definition">
              {entry.viaForm && (
                <p className="mb-1 text-xs text-muted">
                  "{target.surface}" adalah bentuk dari "{entry.word || entry.viaForm}".
                </p>
              )}
              {entry.meanings.slice(0, showAllSenses ? 4 : 2).map((m) => (
                <div key={m.partOfSpeech} className="mb-2">
                  <p className="text-xs font-semibold text-muted italic">{m.partOfSpeech}</p>
                  <ol className="list-decimal pl-5 text-sm">
                    {m.senses.slice(0, showAllSenses ? 4 : 2).map((s, i) => (
                      <li key={i} className="mb-1">
                        {s.definition}
                        {s.example && <span className="block font-serif text-muted italic">“{s.example}”</span>}
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
              {!showAllSenses && (entry.meanings.length > 2 || entry.meanings.some((m) => m.senses.length > 2)) && (
                <button type="button" className="text-xs underline" onClick={() => setShowAllSenses(true)}>
                  Lihat semua arti
                </button>
              )}
              <SourceNote {...definition.value.source} />
            </div>
          )}
        </section>
      )}

      {!isPassage && (
        <section className="mb-4">
          <h3 className="mb-1 text-sm font-semibold">Contoh kalimat</h3>
          {fromChapter.length === 0 && savedSentences.length === 0 && tatoeba.state !== 'done' && (
            <p className="text-sm text-muted">Belum ada contoh lain dari bacaanmu.</p>
          )}
          <ul className="space-y-2">
            {fromChapter.slice(0, 3).map((s) => (
              <li key={`c-${s}`} className="font-serif text-sm leading-relaxed">
                {s}
                <span className="block font-sans text-xs text-muted">dari bab ini</span>
              </li>
            ))}
            {savedSentences.map((c) => (
              <li key={c.id} className="font-serif text-sm leading-relaxed">
                <Highlighted sentence={c.sentence} start={c.targetStart} end={c.targetEnd} />
                <span className="block font-sans text-xs text-muted">{c.bookTitle}</span>
              </li>
            ))}
            {tatoeba.state === 'done' &&
              tatoeba.value.ok &&
              tatoeba.value.data.map((ex) => (
                <li key={ex.en} className="font-serif text-sm leading-relaxed">
                  {ex.en}{' '}
                  <a href={ex.source.url} target="_blank" rel="noopener noreferrer" className="font-sans text-xs text-muted underline">
                    Tatoeba
                  </a>
                </li>
              ))}
          </ul>
          {tatoeba.state === 'done' && !tatoeba.value.ok && <Failure outcome={tatoeba.value} notFound="Tatoeba belum punya contoh kalimat untuk ini." />}
          {tatoeba.state === 'idle' && (
            <Button className="mt-2" onClick={() => setWantTatoeba(true)}>
              Cari contoh lain (Tatoeba)
            </Button>
          )}
          {tatoeba.state === 'loading' && <p className="mt-1 text-sm text-muted">Mencari contoh…</p>}
        </section>
      )}

      <section className="mb-4 rounded-lg border border-line p-3">
        <h3 className="mb-1 text-sm font-semibold">Penjelasan AI sesuai konteks</h3>
        {!hasApiKey() ? (
          <p className="text-sm text-muted">
            Opsional. Isi API key Claude di{' '}
            <a className="underline" href={href({ name: 'settings' })}>
              Pengaturan
            </a>{' '}
            untuk penjelasan arti sesuai kalimat dan contoh tambahan.
          </p>
        ) : ai.state === 'idle' ? (
          <Button variant="primary" onClick={() => setAiRequest((n) => n + 1)}>
            Jelaskan dengan AI
          </Button>
        ) : ai.state === 'loading' ? (
          <p className="text-sm text-muted">AI sedang menjelaskan…</p>
        ) : ai.value.ok ? (
          <div className="space-y-2 text-sm" data-testid="ai-result">
            <p>
              <strong className="text-base">{ai.value.data.meaningId}</strong>
              {ai.value.data.partOfSpeech && <span className="ml-2 text-xs text-muted italic">{ai.value.data.partOfSpeech}</span>}
            </p>
            {ai.value.data.simpleDefinition && <p className="italic">{ai.value.data.simpleDefinition}</p>}
            {ai.value.data.explanationId && <p>{ai.value.data.explanationId}</p>}
            {ai.value.data.sentenceTranslation && <p className="text-muted">“{ai.value.data.sentenceTranslation}”</p>}
            {ai.value.data.examples.length > 0 && (
              <ul className="space-y-1">
                {ai.value.data.examples.map((ex) => (
                  <li key={ex.en}>
                    <span className="font-serif">{ex.en}</span>
                    <span className="block text-xs text-muted">{ex.id}</span>
                  </li>
                ))}
              </ul>
            )}
            {!isPassage && ai.value.data.meaningId && (
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => ai.state === 'done' && ai.value.ok && void saveMeaning(ai.value.data.meaningId)}>Pakai arti ini</Button>
                {ai.value.data.baseForm && ai.value.data.baseForm.toLowerCase() !== key && (
                  <Button
                    onClick={() => {
                      if (ai.state === 'done' && ai.value.ok) {
                        setKeyInput(ai.value.data.baseForm.toLowerCase());
                        setEditingKey(true);
                      }
                    }}
                  >
                    Kata dasar: {ai.value.data.baseForm}
                  </Button>
                )}
              </div>
            )}
            <p className="text-xs text-muted">Dibuat oleh {ai.value.model}. AI bisa keliru.</p>
          </div>
        ) : (
          <div>
            <p className="text-sm text-red-700">{ai.value.message}</p>
            <Button className="mt-2" onClick={() => setAiRequest((n) => n + 1)}>
              Coba lagi
            </Button>
          </div>
        )}
      </section>
      </div>
    </aside>
  );
}
