import Dexie, { type EntityTable } from 'dexie';
import type { FsrsCard } from '../srs/scheduler';

export type TermStatus = 'learning' | 'known' | 'ignored';
export type TermKind = 'word' | 'phrase';
export type CardType = 'recognition' | 'cloze';

export interface SpineItem {
  href: string;
  mediaType: string;
  linear: boolean;
}

export interface TocItem {
  label: string;
  /** Full archive path, optionally with #fragment. */
  href: string;
  depth: number;
}

export interface Book {
  /** SHA-256 of the EPUB file. */
  id: string;
  title: string;
  author: string;
  language: string;
  cover?: Blob;
  spine: SpineItem[];
  toc: TocItem[];
  addedAt: number;
  lastOpenedAt: number;
}

export interface BookFile {
  bookId: string;
  blob: Blob;
}

export interface Progress {
  bookId: string;
  spineIndex: number;
  blockIndex: number;
  charOffset: number;
  /** 0..1 through the whole book. */
  percent: number;
  updatedAt: number;
}

export interface Term {
  /** Base form ("run", "give up"). "New" words have no row. */
  key: string;
  kind: TermKind;
  status: TermStatus;
  /** Surface forms seen while reading ("ran", "running"), normalised. */
  forms: string[];
  meaningId: string;
  definitionEn: string;
  ipa: string;
  audioUrl: string;
  note: string;
  createdAt: number;
  updatedAt: number;
}

export interface Context {
  id: string;
  termKey: string;
  bookId: string;
  bookTitle: string;
  sentence: string;
  /** Offsets of the word or phrase inside `sentence`. */
  targetStart: number;
  targetEnd: number;
  sentenceTranslation: string;
  createdAt: number;
}

export interface Card {
  /** `${termKey}|${type}` */
  id: string;
  termKey: string;
  type: CardType;
  contextId: string;
  suspended: 0 | 1;
  fsrs: FsrsCard;
  /** Copy of fsrs.dueAt in ms, for the index. */
  due: number;
  isNew: 0 | 1;
  introducedAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface ReviewLog {
  id?: number;
  cardId: string;
  reviewedAt: number;
  rating: number;
  log: unknown;
}

export interface LookupCacheRow {
  key: string;
  status: 'ok' | 'notFound';
  data: unknown;
  fetchedAt: number;
  expiresAt: number;
}

export interface SettingRow {
  key: string;
  value: unknown;
}

export class AppDB extends Dexie {
  books!: EntityTable<Book, 'id'>;
  bookFiles!: EntityTable<BookFile, 'bookId'>;
  progress!: EntityTable<Progress, 'bookId'>;
  terms!: EntityTable<Term, 'key'>;
  contexts!: EntityTable<Context, 'id'>;
  cards!: EntityTable<Card, 'id'>;
  reviewLogs!: EntityTable<ReviewLog, 'id'>;
  lookupCache!: EntityTable<LookupCacheRow, 'key'>;
  settings!: EntityTable<SettingRow, 'key'>;
  secrets!: EntityTable<SettingRow, 'key'>;

  constructor(name = 'baca-belajar') {
    super(name);
    // Any later change needs a new this.version(n) with an upgrade function; real data lives here.
    this.version(1).stores({
      books: 'id, lastOpenedAt',
      bookFiles: 'bookId',
      progress: 'bookId, updatedAt',
      terms: 'key, *forms, status, updatedAt',
      contexts: 'id, termKey, bookId',
      cards: 'id, termKey, due, [suspended+isNew+due], introducedAt',
      reviewLogs: '++id, cardId, reviewedAt',
      lookupCache: 'key, expiresAt',
      settings: 'key',
      secrets: 'key',
    });
  }
}

export const db = new AppDB();

export function newId(): string {
  return crypto.randomUUID();
}
