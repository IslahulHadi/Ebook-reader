import { Archive, isExternalHref, resolvePath } from './archive';
import { byLocalName } from './package';
import { sanitizeBody } from './sanitize';

const IMAGE_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
};

export function imageMime(path: string): string | null {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return IMAGE_TYPES[ext] ?? null;
}

export interface LoadedChapter {
  fragment: DocumentFragment;
  /** Blob URLs created for images; revoke them when the chapter is left. */
  blobUrls: string[];
}

const XLINK = 'http://www.w3.org/1999/xlink';

/** Parse, rewrite and sanitise one spine item. Nothing reaches the live document before sanitising. */
export function loadChapter(archive: Archive, path: string): LoadedChapter {
  const text = archive.text(path);
  if (text === null) throw new Error('Bab ini tidak ditemukan di dalam file.');

  let doc = new DOMParser().parseFromString(text, 'application/xhtml+xml');
  if (doc.getElementsByTagName('parsererror').length > 0 || !byLocalName(doc, 'body')[0]) {
    doc = new DOMParser().parseFromString(text, 'text/html');
  }
  const body = byLocalName(doc, 'body')[0] ?? doc.documentElement;

  // SVG cover wrappers: <svg><image xlink:href="cover.jpg"/></svg> -> <img>.
  for (const svg of byLocalName(body, 'svg')) {
    const image = byLocalName(svg, 'image')[0];
    const href = image?.getAttributeNS(XLINK, 'href') ?? image?.getAttribute('href');
    if (href) {
      const img = doc.createElementNS('http://www.w3.org/1999/xhtml', 'img');
      img.setAttribute('src', href);
      img.setAttribute('alt', '');
      svg.replaceWith(img);
    }
  }

  for (const img of byLocalName(body, 'img')) {
    const src = img.getAttribute('src') ?? '';
    img.removeAttribute('src');
    img.removeAttribute('srcset');
    if (src && !isExternalHref(src)) {
      const target = resolvePath(path, src).path;
      if (archive.has(target) && imageMime(target)) img.setAttribute('data-img', target);
    }
  }

  for (const a of byLocalName(body, 'a')) {
    const href = a.getAttribute('href') ?? '';
    a.removeAttribute('href');
    if (!href) continue;
    if (isExternalHref(href)) {
      if (/^https?:\/\//i.test(href)) a.setAttribute('data-ext', href);
    } else {
      const r = resolvePath(path, href);
      a.setAttribute('data-href', r.fragment ? `${r.path}#${r.fragment}` : r.path);
    }
  }

  for (const el of Array.from(body.querySelectorAll('[id]'))) {
    el.setAttribute('data-eid', el.getAttribute('id') ?? '');
    el.removeAttribute('id');
  }

  const fragment = sanitizeBody(body);

  // Images are attached only after sanitising, from bytes inside the archive.
  const blobUrls: string[] = [];
  const urlByPath = new Map<string, string>();
  for (const img of Array.from(fragment.querySelectorAll('img'))) {
    const target = img.getAttribute('data-img');
    if (!target) {
      img.remove();
      continue;
    }
    let url = urlByPath.get(target);
    if (!url) {
      const bytes = archive.bytes(target);
      const mime = imageMime(target);
      if (!bytes || !mime) {
        img.remove();
        continue;
      }
      url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
      urlByPath.set(target, url);
      blobUrls.push(url);
    }
    img.setAttribute('src', url);
    img.setAttribute('loading', 'lazy');
    img.setAttribute('decoding', 'async');
  }
  return { fragment, blobUrls };
}
