import { unzipSync } from 'fflate';

export const LIMITS = {
  fileBytes: 100 * 1024 * 1024,
  entries: 10_000,
  entryBytes: 20 * 1024 * 1024,
  totalBytes: 300 * 1024 * 1024,
};

export class EpubError extends Error {}

export interface EntryInfo {
  name: string;
  size: number;
}

/**
 * Read-only view of an EPUB (zip) file. Entries are decompressed on demand,
 * after the declared sizes have been checked against the limits above.
 */
export class Archive {
  private readonly data: Uint8Array;
  private readonly entries = new Map<string, EntryInfo>();
  private readonly lowerCase = new Map<string, string>();
  private readonly cache = new Map<string, Uint8Array>();

  constructor(data: Uint8Array) {
    if (data.byteLength > LIMITS.fileBytes) throw new EpubError('File terlalu besar (maksimal 100 MB).');
    this.data = data;
    let total = 0;
    try {
      unzipSync(data, {
        filter: (f) => {
          if (this.entries.size >= LIMITS.entries) throw new EpubError('Isi file EPUB terlalu banyak.');
          if (f.originalSize > LIMITS.entryBytes) {
            // Skip oversized entries (usually video or audio) instead of rejecting the whole book.
            return false;
          }
          total += f.originalSize;
          if (total > LIMITS.totalBytes) throw new EpubError('Isi EPUB terlalu besar setelah dibuka.');
          this.entries.set(f.name, { name: f.name, size: f.originalSize });
          this.lowerCase.set(f.name.toLowerCase(), f.name);
          return false;
        },
      });
    } catch (e) {
      if (e instanceof EpubError) throw e;
      throw new EpubError('File ini bukan EPUB yang valid (tidak bisa dibuka sebagai zip).');
    }
    if (this.entries.size === 0) throw new EpubError('File EPUB kosong.');
  }

  /** Resolve a path, tolerating percent-encoding and letter-case mismatches. */
  resolve(path: string): string | null {
    const candidates = [path];
    try {
      candidates.push(decodeURIComponent(path));
    } catch {
      // keep the raw path
    }
    for (const p of candidates) {
      if (this.entries.has(p)) return p;
      const lc = this.lowerCase.get(p.toLowerCase());
      if (lc) return lc;
    }
    return null;
  }

  has(path: string): boolean {
    return this.resolve(path) !== null;
  }

  bytes(path: string): Uint8Array | null {
    const name = this.resolve(path);
    if (!name) return null;
    const hit = this.cache.get(name);
    if (hit) return hit;
    let out: Uint8Array | undefined;
    try {
      const res = unzipSync(this.data, { filter: (f) => f.name === name });
      out = res[name];
    } catch {
      return null;
    }
    if (!out) return null;
    if (out.byteLength < 2 * 1024 * 1024) this.cache.set(name, out);
    return out;
  }

  text(path: string): string | null {
    const b = this.bytes(path);
    return b ? decodeText(b) : null;
  }

  names(): string[] {
    return [...this.entries.keys()];
  }
}

/** Decode XML/HTML bytes, honouring a BOM or an encoding declaration. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
  const m = /encoding\s*=\s*["']([\w-]+)["']/i.exec(head) ?? /charset\s*=\s*["']?([\w-]+)/i.exec(head);
  const label = m?.[1]?.toLowerCase();
  if (label && label !== 'utf-8' && label !== 'utf8') {
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // unknown label: fall through to UTF-8
    }
  }
  return new TextDecoder('utf-8').decode(bytes);
}

/** Join a relative href onto the directory of `base` (both archive paths). Strips the fragment. */
export function resolvePath(base: string, href: string): { path: string; fragment: string } {
  const hashAt = href.indexOf('#');
  const fragment = hashAt >= 0 ? href.slice(hashAt + 1) : '';
  const rel = hashAt >= 0 ? href.slice(0, hashAt) : href;
  if (!rel) return { path: base, fragment };
  const parts = rel.startsWith('/') ? [] : base.split('/').slice(0, -1);
  for (const seg of rel.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.' && seg !== '') parts.push(seg);
  }
  return { path: parts.join('/'), fragment };
}

export function isExternalHref(href: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(href);
}
