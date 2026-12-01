import { useCallback, useEffect, useRef, useState } from 'react';
import { db, type Card, type Context, type Term } from '../db/schema';
import { useSettings } from '../db/settings';
import { playWord, speak } from '../audio/speak';
import { Button, SpeakerIcon } from '../app/ui';
import { answerCard, buildQueue, startOfDay } from './queue';
import { GRADES, intervalLabel, previewDue, type Grade } from './scheduler';
import { checkAnswer, makeCloze, suggestedGrade, type AnswerResult } from './cloze';

interface Current {
  card: Card;
  term: Term;
  context: Context | undefined;
}

type Phase = { name: 'front' } | { name: 'back'; result?: AnswerResult; typed?: string };

function Sentence({ context, hideTarget }: { context: Context; hideTarget?: boolean }) {
  const before = context.sentence.slice(0, context.targetStart);
  const target = context.sentence.slice(context.targetStart, context.targetEnd);
  const after = context.sentence.slice(context.targetEnd);
  return (
    <p className="font-serif text-xl leading-relaxed">
      {before}
      {hideTarget ? <span className="inline-block min-w-16 border-b-2 border-accent px-1 text-transparent">{target}</span> : <mark className="rounded bg-yellow-200 px-0.5 text-black">{target}</mark>}
      {after}
    </p>
  );
}

export function ReviewScreen() {
  const settings = useSettings();
  const [current, setCurrent] = useState<Current | null>(null);
  const [loading, setLoading] = useState(true);
  const [phase, setPhase] = useState<Phase>({ name: 'front' });
  const [typed, setTyped] = useState('');
  const [intervals, setIntervals] = useState<Record<Grade, string> | null>(null);
  const [nextAt, setNextAt] = useState<number | null>(null);
  const [doneToday, setDoneToday] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const loadNext = useCallback(async () => {
    setLoading(true);
    const now = new Date();
    const q = await buildQueue(now, settings.newCardsPerDay);
    setDoneToday(await db.reviewLogs.where('reviewedAt').aboveOrEqual(startOfDay(now)).count());
    setRemaining(q.due.length + q.newCards.length);
    setNextAt(q.nextLearningAt);
    for (const card of [...q.due, ...q.newCards]) {
      const term = await db.terms.get(card.termKey);
      if (!term || term.status !== 'learning') {
        // The word was deleted or marked known elsewhere.
        await db.cards.update(card.id, { suspended: 1 });
        continue;
      }
      const context = (card.contextId && (await db.contexts.get(card.contextId))) || (await db.contexts.where('termKey').equals(term.key).first());
      if (card.type === 'cloze' && !context) {
        await db.cards.update(card.id, { suspended: 1 });
        continue;
      }
      const due = await previewDue(card.fsrs, now);
      setIntervals(Object.fromEntries(GRADES.map((g) => [g.grade, intervalLabel(now, due[g.grade])])) as Record<Grade, string>);
      setCurrent({ card, term, context });
      setPhase({ name: 'front' });
      setTyped('');
      setLoading(false);
      return;
    }
    setCurrent(null);
    setLoading(false);
  }, [settings.newCardsPerDay]);

  useEffect(() => {
    void loadNext();
  }, [loadNext]);

  // Cards in a learning step come back after a few minutes.
  useEffect(() => {
    if (current || nextAt === null) return;
    const ms = Math.max(1000, nextAt - Date.now() + 500);
    if (ms > 30 * 60_000) return;
    const t = window.setTimeout(() => void loadNext(), ms);
    return () => window.clearTimeout(t);
  }, [current, nextAt, loadNext]);

  useEffect(() => {
    if (current?.card.type === 'cloze' && phase.name === 'front') inputRef.current?.focus();
  }, [current, phase]);

  async function grade(g: Grade) {
    if (!current) return;
    await answerCard(current.card, g, new Date());
    await loadNext();
  }

  function reveal() {
    if (!current) return;
    if (current.card.type === 'cloze' && current.context) {
      const answer = current.context.sentence.slice(current.context.targetStart, current.context.targetEnd);
      setPhase({ name: 'back', result: checkAnswer(typed, answer, current.term.key), typed });
    } else setPhase({ name: 'back' });
  }

  // Keyboard: Space/Enter reveals, 1-4 rate.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!current) return;
      const inInput = (e.target as HTMLElement | null)?.tagName === 'INPUT';
      if (phase.name === 'front') {
        if ((e.key === ' ' && !inInput) || (e.key === 'Enter' && inInput)) {
          e.preventDefault();
          reveal();
        }
        return;
      }
      const g = GRADES.find((x) => x.key === e.key);
      if (g) {
        e.preventDefault();
        void grade(g.grade);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (loading && !current) return <p className="text-muted">Memuat kartu…</p>;

  if (!current) {
    return (
      <div className="mx-auto max-w-xl rounded-xl border border-line bg-panel p-8 text-center">
        <p className="text-xl font-semibold">{doneToday > 0 ? 'Selesai untuk sekarang!' : 'Belum ada kartu untuk diulas.'}</p>
        <p className="mt-2 text-sm text-muted">
          {doneToday > 0 ? `${doneToday} ulasan hari ini. ` : 'Tandai kata sebagai "Belajar" saat membaca, nanti kartunya muncul di sini. '}
          {nextAt !== null && nextAt - Date.now() < 30 * 60_000 && `Kartu berikutnya sekitar ${Math.max(1, Math.round((nextAt - Date.now()) / 60_000))} menit lagi.`}
        </p>
      </div>
    );
  }

  const { card, term, context } = current;
  const cloze = card.type === 'cloze' && context ? makeCloze(context.sentence, context.targetStart, context.targetEnd) : null;
  const voice = { voiceURI: settings.voiceURI, rate: settings.speechRate };
  const suggested = phase.name === 'back' && phase.result ? suggestedGrade(phase.result) : null;

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-3 flex items-center justify-between text-sm text-muted">
        <span>{card.type === 'cloze' ? 'Isi bagian kosong' : 'Apa arti kata ini?'}</span>
        <span>
          {remaining} tersisa · {doneToday} selesai hari ini
        </span>
      </div>

      <div className="rounded-xl border border-line bg-panel p-6" data-testid="review-card">
        {card.type === 'recognition' ? (
          <>
            <p className="mb-4 font-serif text-3xl font-bold">{term.key}</p>
            {context && <Sentence context={context} />}
          </>
        ) : (
          cloze && (
            <>
              <p className="font-serif text-xl leading-relaxed">
                {cloze.before}
                {phase.name === 'front' ? (
                  <input
                    ref={inputRef}
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    aria-label="Jawaban"
                    autoComplete="off"
                    spellCheck={false}
                    className="mx-1 inline-block w-40 border-b-2 border-accent bg-transparent px-1 text-center outline-none"
                  />
                ) : (
                  <mark className="rounded bg-yellow-200 px-0.5 text-black">{cloze.answer}</mark>
                )}
                {cloze.after}
              </p>
              <p className="mt-3 text-sm text-muted">Petunjuk: {term.meaningId || '(belum ada arti)'}</p>
            </>
          )
        )}

        {phase.name === 'back' && (
          <div className="mt-6 border-t border-line pt-4">
            {phase.result && (
              <p className={`mb-3 font-semibold ${phase.result === 'correct' ? 'text-green-700' : phase.result === 'almost' ? 'text-amber-700' : 'text-red-700'}`}>
                {phase.result === 'correct' ? 'Benar!' : phase.result === 'almost' ? `Hampir. Jawabannya "${cloze?.answer}".` : `Jawabannya "${cloze?.answer}"${phase.typed ? `, bukan "${phase.typed}"` : ''}.`}
              </p>
            )}
            <p className="text-2xl font-semibold">{term.meaningId || <span className="text-muted">(belum ada arti)</span>}</p>
            {term.ipa && <p className="text-sm text-muted">{term.ipa}</p>}
            {term.definitionEn && <p className="mt-1 text-sm italic">{term.definitionEn}</p>}
            {context?.sentenceTranslation && <p className="mt-2 text-sm text-muted">“{context.sentenceTranslation}”</p>}
            {context && <p className="mt-2 text-xs text-muted">dari {context.bookTitle}</p>}
          </div>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => void playWord(term.key, term.audioUrl, voice)}>
            <SpeakerIcon /> Kata
          </Button>
          {context && (
            <Button onClick={() => void speak(context.sentence, voice)}>
              <SpeakerIcon /> Kalimat
            </Button>
          )}
        </div>
      </div>

      <div className="mt-4">
        {phase.name === 'front' ? (
          <Button variant="primary" className="w-full justify-center py-3" onClick={reveal}>
            {card.type === 'cloze' ? 'Periksa (Enter)' : 'Tampilkan jawaban (Spasi)'}
          </Button>
        ) : (
          <div className="grid grid-cols-4 gap-2" role="group" aria-label="Seberapa ingat?">
            {GRADES.map((g) => (
              <button
                key={g.grade}
                type="button"
                onClick={() => void grade(g.grade)}
                className={`rounded-lg border px-2 py-2 text-sm hover:bg-soft ${suggested === g.grade ? 'border-accent ring-2 ring-accent' : 'border-line'}`}
              >
                <span className="block font-semibold">{g.label}</span>
                <span className="block text-xs text-muted">
                  {intervals?.[g.grade]} · {g.key}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
