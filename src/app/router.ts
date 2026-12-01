import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'library' }
  | { name: 'read'; bookId: string }
  | { name: 'vocab' }
  | { name: 'review' }
  | { name: 'settings' };

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  switch (parts[0]) {
    case 'read':
      return parts[1] ? { name: 'read', bookId: decodeURIComponent(parts[1]) } : { name: 'library' };
    case 'vocab':
      return { name: 'vocab' };
    case 'review':
      return { name: 'review' };
    case 'settings':
      return { name: 'settings' };
    default:
      return { name: 'library' };
  }
}

export function href(route: Route): string {
  return route.name === 'read' ? `#/read/${encodeURIComponent(route.bookId)}` : route.name === 'library' ? '#/' : `#/${route.name}`;
}

export function navigate(route: Route): void {
  window.location.hash = href(route);
}

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return parseHash(hash);
}
