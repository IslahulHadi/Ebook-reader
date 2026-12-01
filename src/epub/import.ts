import { Archive, EpubError } from './archive';
import { imageMime } from './chapter';
import { parsePackage } from './package';
import { db, type Book } from '../db/schema';

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface ImportResult {
  bookId: string;
  alreadyExisted: boolean;
  title: string;
}

export async function importEpub(file: Blob): Promise<ImportResult> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const id = await sha256(bytes);
  const existing = await db.books.get(id);
  if (existing) return { bookId: id, alreadyExisted: true, title: existing.title };

  const archive = new Archive(bytes);
  const pkg = parsePackage(archive);

  let cover: Blob | undefined;
  if (pkg.coverPath) {
    const coverBytes = archive.bytes(pkg.coverPath);
    const mime = imageMime(pkg.coverPath);
    if (coverBytes && mime) cover = new Blob([coverBytes as BlobPart], { type: mime });
  }

  const now = Date.now();
  const book: Book = {
    id,
    title: pkg.title,
    author: pkg.author,
    language: pkg.language,
    cover,
    spine: pkg.spine,
    toc: pkg.toc,
    addedAt: now,
    lastOpenedAt: now,
  };
  await db.transaction('rw', [db.books, db.bookFiles], async () => {
    await db.books.put(book);
    await db.bookFiles.put({ bookId: id, blob: new Blob([bytes as BlobPart], { type: 'application/epub+zip' }) });
  });
  return { bookId: id, alreadyExisted: false, title: book.title };
}

export async function deleteBook(bookId: string): Promise<void> {
  // Saved words and sentences stay: they belong to the learner, not the book.
  await db.transaction('rw', [db.books, db.bookFiles, db.progress], async () => {
    await db.books.delete(bookId);
    await db.bookFiles.delete(bookId);
    await db.progress.delete(bookId);
  });
}

const archives = new Map<string, Archive>();

/** Opened archives are kept for the session (one per book). */
export async function openBookArchive(bookId: string): Promise<Archive> {
  const hit = archives.get(bookId);
  if (hit) return hit;
  const file = await db.bookFiles.get(bookId);
  if (!file) throw new EpubError('File buku tidak ditemukan. Coba impor ulang.');
  const archive = new Archive(new Uint8Array(await file.blob.arrayBuffer()));
  archives.clear();
  archives.set(bookId, archive);
  return archive;
}
