import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { href, type Route } from './router';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-ink text-ink-fg hover:opacity-85',
  secondary: 'bg-panel text-fg border border-line shadow-sm hover:bg-soft',
  ghost: 'text-fg hover:bg-soft',
  danger: 'text-red-700 dark:text-red-400 border border-line hover:bg-red-50 hover:text-red-800',
};

export function Button({ variant = 'secondary', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button type="button" className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium transition ${VARIANTS[variant]} ${className}`} {...props} />;
}

export function NavLink({ to, children, active }: { to: Route; children: ReactNode; active?: boolean }) {
  return (
    <a
      href={href(to)}
      aria-current={active ? 'page' : undefined}
      className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium transition ${active ? 'bg-ink text-ink-fg' : 'text-muted hover:bg-soft hover:text-fg'}`}
    >
      {children}
    </a>
  );
}

export function Wordmark({ className = '' }: { className?: string }) {
  return (
    <span className={`font-extrabold tracking-tight lowercase ${className}`}>
      baca<span className="text-brand">&amp;</span>belajar
    </span>
  );
}

const TABS: { route: Route; name: Route['name']; label: string; icon: ReactNode }[] = [
  { route: { name: 'library' }, name: 'library', label: 'Rak', icon: <path d="M5 4h4v16H5zM10 4h4v16h-4zM15.5 5l3.5-.9 3 15.5-3.5.9z" /> },
  { route: { name: 'review' }, name: 'review', label: 'Ulasan', icon: <><rect x="4" y="7" width="13" height="13" rx="2" /><path d="M8 4h10a2 2 0 0 1 2 2v10" /></> },
  { route: { name: 'vocab' }, name: 'vocab', label: 'Kosakata', icon: <path d="M4 6h16M4 12h16M4 18h10" /> },
  { route: { name: 'settings' }, name: 'settings', label: 'Pengaturan', icon: <><circle cx="12" cy="12" r="3" /><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" /></> },
];

/** Phones get a bottom tab bar, like a native app; wider screens use the pills in the top bar. */
function BottomTabs({ current, dueCount }: { current: Route['name']; dueCount?: number }) {
  return (
    <nav aria-label="Menu" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden">
      <ul className="grid grid-cols-4">
        {TABS.map((t) => (
          <li key={t.name}>
            <a
              href={href(t.route)}
              aria-current={current === t.name ? 'page' : undefined}
              className={`relative flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${current === t.name ? 'text-fg' : 'text-muted'}`}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={current === t.name ? 2.2 : 1.7} strokeLinecap="round" strokeLinejoin="round">
                {t.icon}
              </svg>
              {t.label}
              {t.name === 'review' && dueCount ? (
                <span className="absolute top-1 left-1/2 ml-2 rounded-full bg-brand px-1.5 text-[10px] font-semibold text-white">{dueCount}</span>
              ) : null}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function TopBar({ current, dueCount }: { current: Route['name']; dueCount?: number }) {
  return (
    <>
    <BottomTabs current={current} dueCount={dueCount} />
    <header className="sticky top-0 z-20 bg-bg/90 backdrop-blur">
      <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3 sm:px-6">
        <a href="#/" aria-label="Baca & Belajar, rak buku" className="shrink-0 text-[1.7rem] sm:text-2xl">
          <Wordmark />
        </a>
        {/* Phones: one floating pill, like the reference's "Sign in". */}
        <a
          href={href({ name: 'review' })}
          className="ml-auto rounded-full bg-panel px-4 py-2 text-sm font-medium shadow-[0_2px_12px_rgba(0,0,0,0.08)] ring-1 ring-line sm:hidden"
        >
          Latihan{dueCount ? <span className="ml-1.5 rounded-full bg-brand px-1.5 text-xs font-semibold text-white">{dueCount}</span> : null}
        </a>
        <nav aria-label="Menu utama" className="ml-auto hidden items-center gap-1 sm:flex">
          <NavLink to={{ name: 'library' }} active={current === 'library'}>
            Rak buku
          </NavLink>
          <NavLink to={{ name: 'review' }} active={current === 'review'}>
            Ulasan
            {dueCount ? <span className="ml-1.5 rounded-full bg-brand px-1.5 text-xs font-semibold text-white">{dueCount}</span> : null}
          </NavLink>
          <NavLink to={{ name: 'vocab' }} active={current === 'vocab'}>
            Kosakata
          </NavLink>
          <NavLink to={{ name: 'settings' }} active={current === 'settings'}>
            Pengaturan
          </NavLink>
        </nav>
      </div>
    </header>
    </>
  );
}

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-panel p-5 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function SourceNote({ name, url, license }: { name: string; url?: string; license?: string }) {
  return (
    <p className="mt-1 text-xs text-muted">
      Sumber:{' '}
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer" className="underline">
          {name}
        </a>
      ) : (
        name
      )}
      {license ? ` (${license})` : ''}
    </p>
  );
}

export function SpeakerIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor">
      <path d="M10 3.5 5.5 7H3a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h2.5l4.5 3.5a.6.6 0 0 0 1-.5V4a.6.6 0 0 0-1-.5Zm4.2 2.3a.75.75 0 0 0-1.06 1.06 4.4 4.4 0 0 1 0 6.28.75.75 0 1 0 1.06 1.06 5.9 5.9 0 0 0 0-8.4Z" />
    </svg>
  );
}
