import { Archive, EpubError, resolvePath } from './archive';
import type { SpineItem, TocItem } from '../db/schema';

export interface ManifestItem {
  id: string;
  href: string;
  mediaType: string;
  properties: string[];
}

export interface PackageInfo {
  opfPath: string;
  title: string;
  author: string;
  language: string;
  manifest: Map<string, ManifestItem>;
  spine: SpineItem[];
  toc: TocItem[];
  coverPath: string | null;
}

export function parseXml(text: string): Document | null {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) return null;
  return doc;
}

/** Elements by local name, ignoring namespaces (EPUBs are inconsistent about prefixes). */
export function byLocalName(root: Document | Element, name: string): Element[] {
  return Array.from(root.getElementsByTagNameNS('*', name));
}

function textOf(root: Document, name: string): string {
  return byLocalName(root, name)[0]?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

export function parsePackage(archive: Archive): PackageInfo {
  const encryption = archive.text('META-INF/encryption.xml');
  if (encryption && isDrmProtected(encryption)) {
    throw new EpubError('Buku ini dilindungi DRM, jadi isinya tidak bisa dibaca di aplikasi ini.');
  }

  const containerText = archive.text('META-INF/container.xml');
  let opfPath: string | null = null;
  if (containerText) {
    const container = parseXml(containerText);
    opfPath = container ? (byLocalName(container, 'rootfile')[0]?.getAttribute('full-path') ?? null) : null;
  }
  // Some broken files lack container.xml; fall back to the first .opf entry.
  opfPath ??= archive.names().find((n) => n.toLowerCase().endsWith('.opf')) ?? null;
  if (!opfPath) throw new EpubError('Struktur EPUB tidak dikenali (file .opf tidak ditemukan).');

  const opfText = archive.text(opfPath);
  const opf = opfText ? parseXml(opfText) : null;
  if (!opf) throw new EpubError('Metadata buku (OPF) rusak.');

  const manifest = new Map<string, ManifestItem>();
  for (const item of byLocalName(opf, 'item')) {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    if (!id || !href) continue;
    manifest.set(id, {
      id,
      href: resolvePath(opfPath, href).path,
      mediaType: (item.getAttribute('media-type') ?? '').toLowerCase(),
      properties: (item.getAttribute('properties') ?? '').split(/\s+/).filter(Boolean),
    });
  }

  const spineEl = byLocalName(opf, 'spine')[0];
  const spine: SpineItem[] = [];
  for (const ref of byLocalName(opf, 'itemref')) {
    const item = manifest.get(ref.getAttribute('idref') ?? '');
    if (!item || !archive.has(item.href)) continue;
    if (!/html|xml/.test(item.mediaType) && !/\.x?html?$/i.test(item.href)) continue;
    spine.push({ href: item.href, mediaType: item.mediaType, linear: ref.getAttribute('linear') !== 'no' });
  }
  if (spine.length === 0) throw new EpubError('Buku ini tidak berisi bab yang bisa dibaca.');

  let coverPath: string | null = null;
  const coverItem = [...manifest.values()].find((m) => m.properties.includes('cover-image'));
  if (coverItem) coverPath = coverItem.href;
  else {
    const metaCover = byLocalName(opf, 'meta').find((m) => m.getAttribute('name') === 'cover');
    const id = metaCover?.getAttribute('content');
    const item = id ? manifest.get(id) : undefined;
    if (item && item.mediaType.startsWith('image/')) coverPath = item.href;
  }

  const navItem = [...manifest.values()].find((m) => m.properties.includes('nav'));
  const ncxId = spineEl?.getAttribute('toc');
  const ncxItem = (ncxId ? manifest.get(ncxId) : undefined) ?? [...manifest.values()].find((m) => m.mediaType === 'application/x-dtbncx+xml');

  let toc: TocItem[] = [];
  if (navItem) toc = parseNav(archive, navItem.href);
  if (toc.length === 0 && ncxItem) toc = parseNcx(archive, ncxItem.href);
  if (toc.length === 0) toc = spine.map((s, i) => ({ label: `Bagian ${i + 1}`, href: s.href, depth: 0 }));

  return {
    opfPath,
    title: textOf(opf, 'title') || 'Tanpa judul',
    author: byLocalName(opf, 'creator')
      .map((c) => c.textContent?.trim())
      .filter(Boolean)
      .join(', '),
    language: textOf(opf, 'language'),
    manifest,
    spine,
    toc,
    coverPath,
  };
}

/** Font obfuscation (IDPF / Adobe) is harmless; any other encrypted content means DRM. */
function isDrmProtected(encryptionXml: string): boolean {
  const doc = parseXml(encryptionXml);
  if (!doc) return false;
  const methods = byLocalName(doc, 'EncryptionMethod').map((m) => m.getAttribute('Algorithm') ?? '');
  const fontOnly = methods.every((a) => a === 'http://www.idpf.org/2008/embedding' || a === 'http://ns.adobe.com/pdf/enc#RC');
  return methods.length > 0 && !fontOnly;
}

function parseNav(archive: Archive, navPath: string): TocItem[] {
  const text = archive.text(navPath);
  if (!text) return [];
  const doc = parseXml(text) ?? new DOMParser().parseFromString(text, 'text/html');
  const navs = byLocalName(doc, 'nav');
  const tocNav =
    navs.find((n) => (n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') ?? n.getAttribute('epub:type') ?? '').split(/\s+/).includes('toc')) ??
    navs.find((n) => n.getAttribute('role') === 'doc-toc') ??
    navs[0];
  if (!tocNav) return [];
  const out: TocItem[] = [];
  const walk = (list: Element, depth: number) => {
    for (const li of Array.from(list.children).filter((c) => c.localName === 'li')) {
      const a = Array.from(li.children).find((c) => c.localName === 'a' || c.localName === 'span');
      const href = a?.getAttribute('href');
      const label = a?.textContent?.replace(/\s+/g, ' ').trim();
      if (a && href && label) {
        const r = resolvePath(navPath, href);
        out.push({ label, href: r.fragment ? `${r.path}#${r.fragment}` : r.path, depth });
      }
      const sub = Array.from(li.children).find((c) => c.localName === 'ol' || c.localName === 'ul');
      if (sub) walk(sub, depth + 1);
    }
  };
  const top = Array.from(tocNav.children).find((c) => c.localName === 'ol' || c.localName === 'ul');
  if (top) walk(top, 0);
  return out;
}

function parseNcx(archive: Archive, ncxPath: string): TocItem[] {
  const text = archive.text(ncxPath);
  const doc = text ? parseXml(text) : null;
  if (!doc) return [];
  const navMap = byLocalName(doc, 'navMap')[0];
  if (!navMap) return [];
  const out: TocItem[] = [];
  const walk = (parent: Element, depth: number) => {
    for (const np of Array.from(parent.children).filter((c) => c.localName === 'navPoint')) {
      const label = byLocalName(np, 'text')[0]?.textContent?.replace(/\s+/g, ' ').trim();
      const src = byLocalName(np, 'content')[0]?.getAttribute('src');
      if (label && src) {
        const r = resolvePath(ncxPath, src);
        out.push({ label, href: r.fragment ? `${r.path}#${r.fragment}` : r.path, depth });
      }
      walk(np, depth + 1);
    }
  };
  walk(navMap, 0);
  return out;
}
