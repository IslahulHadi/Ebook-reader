import { useEffect, useRef } from 'react';
import { updateSettings } from '../db/settings';

const STRIP = [
  ['#f3d9c6', '#c2410c', 'Short Stories'],
  ['#dbeee0', '#15803d', 'The Old Man'],
  ['#f6dbe6', '#be185d', 'Little Words'],
  ['#d7e6f5', '#1d4ed8', 'Classics'],
  ['#ede4f7', '#6d28d9', 'Small Habits'],
  ['#f5ecd0', '#a16207', 'Notes'],
];

/**
 * First-run introduction, shown once over the blurred library.
 * A bottom sheet on phones, a centred card on wider screens.
 */
export function WelcomeSheet() {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const close = () => void updateSettings({ welcomed: true });

  useEffect(() => {
    buttonRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 backdrop-blur-md sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
      <div className="w-full max-w-md overflow-hidden rounded-t-[2rem] bg-panel shadow-2xl sm:rounded-[2rem]">
        {/* Tilted strip of covers fading into the card */}
        <div aria-hidden="true" className="relative h-24 overflow-hidden">
          <div className="absolute -top-6 left-1/2 flex w-[140%] -translate-x-1/2 -rotate-[8deg] gap-3">
            {STRIP.map(([bg, ink, title]) => (
              <div key={title} className="aspect-[3/2] w-28 shrink-0 rounded-md p-2 font-serif text-[11px] font-bold shadow-sm" style={{ background: bg, color: ink }}>
                {title}
              </div>
            ))}
          </div>
          <div className="absolute inset-0 bg-gradient-to-b from-transparent to-[var(--panel)]" />
        </div>

        <div className="-mt-8 flex flex-col items-center px-7 pb-8 text-center">
          <img src="/favicon.svg" alt="" className="relative h-16 w-16 rounded-2xl shadow-lg" />
          <span className="mt-5 rounded-full bg-brand-soft px-3 py-1 text-[13px] font-medium text-brand">Bukumu, jadi latihan</span>
          <h2 id="welcome-title" className="mt-3 text-[1.7rem] leading-tight font-bold tracking-tight">
            Membaca saja tidak cukup, <span className="text-brand">latihan yang membuatmu ingat.</span>
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Buka buku bahasa Inggris apa saja, klik kata yang belum kamu tahu, lalu latih lewat kartu dari kalimat aslinya. Sedikit tiap hari, menempel selamanya.
          </p>
          <button ref={buttonRef} type="button" onClick={close} className="mt-7 w-full rounded-full bg-ink py-3.5 text-base font-semibold text-ink-fg transition hover:opacity-85">
            Mulai membaca
          </button>
          <p className="mt-3 text-xs text-muted">Tanpa akun. Semua data tersimpan di perangkat ini.</p>
        </div>
      </div>
    </div>
  );
}
