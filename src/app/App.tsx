import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useRoute } from './router';
import { TopBar } from './ui';
import { UpdateBanner } from './UpdateBanner';
import { WelcomeSheet } from './WelcomeSheet';
import { useSettings, loadApiKey, getSettings } from '../db/settings';
import { loadLemmatizer } from '../text/lemma';
import { countDue } from '../srs/queue';
import { pruneCache } from '../db/cache';
import { LibraryScreen } from '../library/LibraryScreen';
import { ReaderScreen } from '../reader/ReaderScreen';
import { VocabScreen } from '../vocab/VocabScreen';
import { ReviewScreen } from '../srs/ReviewScreen';
import { SettingsScreen } from '../settings/SettingsScreen';

export function App() {
  const route = useRoute();
  const settings = useSettings();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
  }, [settings.theme]);

  useEffect(() => {
    // The lexicon is needed for word colours; load it and the saved key before showing books.
    Promise.allSettled([loadLemmatizer(), loadApiKey()]).then(() => setReady(true));
    pruneCache().catch(() => {});
  }, []);

  // undefined until the stored settings are read, so the welcome sheet never flashes for returning users.
  const stored = useLiveQuery(getSettings, []);

  // Re-runs automatically when the cards table changes.
  const dueCount = useLiveQuery(() => countDue(new Date(), settings.newCardsPerDay), [settings.newCardsPerDay, route.name], 0);

  if (!ready) {
    return <div className="grid h-screen place-items-center text-muted">Memuat…</div>;
  }

  return (
    <>
      <UpdateBanner />
      {route.name === 'read' ? (
        <ReaderScreen key={route.bookId} bookId={route.bookId} />
      ) : (
        <>
          <TopBar current={route.name} dueCount={dueCount} />
          <main className="mx-auto max-w-5xl px-4 pt-2 pb-28 sm:px-6 sm:pb-16">
            {route.name === 'library' && <LibraryScreen />}
            {route.name === 'vocab' && <VocabScreen />}
            {route.name === 'review' && <ReviewScreen />}
            {route.name === 'settings' && <SettingsScreen />}
          </main>
        </>
      )}
      {stored && !stored.welcomed && route.name === 'library' && <WelcomeSheet />}
    </>
  );
}
