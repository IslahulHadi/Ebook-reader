export type FailReason =
  | 'offline'
  | 'network'
  | 'notFound'
  | 'rateLimited'
  | 'quota'
  | 'timeout'
  | 'server'
  | 'badResponse'
  | 'aborted'
  | 'unavailable';

export interface SourceInfo {
  name: string;
  url?: string;
  license?: string;
}

export type Outcome<T> = { ok: true; data: T; source: SourceInfo } | { ok: false; reason: FailReason; detail?: string };

export interface DictSense {
  definition: string;
  example?: string;
}

export interface DictMeaning {
  partOfSpeech: string;
  senses: DictSense[];
}

export interface DictEntry {
  word: string;
  phonetic: string;
  audioUrl: string;
  meanings: DictMeaning[];
  /** Set when the entry was reached through "past tense of …" and similar. */
  viaForm?: string;
}

export interface Translation {
  text: string;
  alternatives: string[];
}

export interface ExampleSentence {
  en: string;
  id?: string;
  source: SourceInfo;
}

export function failMessage(reason: FailReason, detail?: string): string {
  switch (reason) {
    case 'offline':
      return 'Sedang offline. Kata tetap bisa disimpan; lengkapi artinya nanti.';
    case 'network':
      return 'Gagal terhubung ke layanan (mungkin dibatasi sementara). Coba lagi sebentar lagi.';
    case 'notFound':
      return 'Tidak ditemukan di kamus. Kamu bisa menulis artinya sendiri.';
    case 'rateLimited':
      return 'Layanan sedang membatasi permintaan. Coba lagi beberapa menit lagi.';
    case 'quota':
      return 'Kuota terjemahan gratis hari ini habis. Coba lagi besok, atau isi email di Pengaturan untuk kuota lebih besar.';
    case 'timeout':
      return 'Layanan terlalu lama menjawab.';
    case 'server':
      return 'Layanan sedang bermasalah.';
    case 'badResponse':
      return 'Jawaban layanan tidak bisa dibaca.';
    case 'unavailable':
      return detail ?? 'Tidak tersedia.';
    case 'aborted':
      return '';
  }
}

const SEVERITY: FailReason[] = ['offline', 'network', 'quota', 'rateLimited', 'timeout', 'server', 'badResponse', 'unavailable', 'notFound', 'aborted'];

/** The failure worth showing when several sources failed. */
export function worstReason(reasons: FailReason[]): FailReason {
  for (const r of SEVERITY) if (reasons.includes(r)) return r;
  return 'notFound';
}
