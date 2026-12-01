import { useRegisterSW } from 'virtual:pwa-register/react';

/** A new version never reloads by itself (that would interrupt reading); the user chooses when. */
export function UpdateBanner() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    offlineReady: [offlineReady, setOfflineReady],
    updateServiceWorker,
  } = useRegisterSW();

  if (!needRefresh && !offlineReady) return null;
  return (
    <div role="status" className="fixed bottom-4 left-4 z-50 flex max-w-sm items-center gap-3 rounded-lg border border-line bg-panel p-3 text-sm shadow-lg">
      <span className="flex-1">{needRefresh ? 'Versi baru tersedia.' : 'Aplikasi siap dipakai offline.'}</span>
      {needRefresh && (
        <button type="button" className="rounded bg-accent px-2 py-1 text-accent-fg" onClick={() => updateServiceWorker(true)}>
          Muat ulang
        </button>
      )}
      <button
        type="button"
        className="rounded px-2 py-1 text-muted hover:bg-soft"
        onClick={() => {
          setNeedRefresh(false);
          setOfflineReady(false);
        }}
      >
        Tutup
      </button>
    </div>
  );
}
