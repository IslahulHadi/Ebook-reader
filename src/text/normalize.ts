/** Text helpers shared by the reader, the vocabulary store and the flashcards. Pure functions. */

const SOFT_HYPHEN = /­/g;
const CURLY_APOSTROPHES = /[‘’ʼ′]/g;
const EDGE_QUOTES = /^['"“”]+|['"“”]+$/g;

/** Replace characters that would break sentence segmentation, keeping the length the same (offsets stay valid). */
export function flattenWhitespace(text: string): string {
  return text.replace(/[\n\r\t\f\v]/g, ' ');
}

/** Lower-case form of a token used as a lookup key: no soft hyphens, straight apostrophes, no possessive. */
export function normalizeToken(raw: string): string {
  let s = raw.replace(SOFT_HYPHEN, '').replace(CURLY_APOSTROPHES, "'").toLowerCase().trim();
  s = s.replace(EDGE_QUOTES, '');
  if (s.endsWith("'s") && s.length > 3) s = s.slice(0, -2);
  else if (s.endsWith("s'") && s.length > 3) s = s.slice(0, -1);
  return s;
}

/** Normalise a phrase or base form typed by the user: words separated by one space. */
export function normalizePhrase(raw: string): string {
  return raw
    .split(/\s+/)
    .map(normalizeToken)
    .filter(Boolean)
    .join(' ');
}

/** True for tokens worth colouring and saving (letters, not numbers). */
export function isLearnableToken(norm: string): boolean {
  return /\p{L}/u.test(norm) && !/\d/.test(norm);
}

/** Normalise a typed answer for comparison. */
export function normalizeAnswer(raw: string): string {
  return raw.replace(CURLY_APOSTROPHES, "'").replace(SOFT_HYPHEN, '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Small stable hash (FNV-1a) for cache keys. */
export function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}
