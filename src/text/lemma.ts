import { normalizeToken } from './normalize';

interface Lemmatizer {
  noun(word: string): string;
  verb(word: string): string;
  adjective(word: string): string;
}

let lemmatizer: Lemmatizer | null = null;
let loading: Promise<void> | null = null;
const memo = new Map<string, string[]>();

/** Small fixes where the dictionary-based lemmatiser gives an unhelpful result for learners. */
const OVERRIDES: Record<string, string> = {
  better: 'good',
  best: 'good',
  worse: 'bad',
  worst: 'bad',
  data: 'data',
  news: 'news',
  people: 'people',
  'i': 'i',
  us: 'we',
  him: 'he',
  her: 'she',
  them: 'they',
  me: 'i',
  is: 'be',
  am: 'be',
  are: 'be',
  was: 'be',
  were: 'be',
  been: 'be',
  being: 'be',
};

/**
 * Load the lexicon (about 3 MB) as its own chunk. Call once before reading;
 * until it finishes, `lemmaCandidates` returns only the word itself.
 */
export function loadLemmatizer(): Promise<void> {
  loading ??= import('wink-lemmatizer').then((mod) => {
    const m = mod as unknown as { default?: Lemmatizer } & Lemmatizer;
    lemmatizer = m.default ?? m;
    memo.clear();
  });
  return loading;
}

export function lemmatizerReady(): boolean {
  return lemmatizer !== null;
}

/**
 * Possible base forms for a normalised token, most likely first, always ending with the token itself.
 * Example: "leaves" -> ["leave", "leaf", "leaves"].
 */
export function lemmaCandidates(token: string): string[] {
  const word = normalizeToken(token);
  const cached = memo.get(word);
  if (cached) return cached;
  const out: string[] = [];
  const add = (w: string | undefined) => {
    if (w && !out.includes(w)) out.push(w);
  };
  if (OVERRIDES[word]) add(OVERRIDES[word]);
  if (lemmatizer && /^[a-z][a-z'-]*$/.test(word)) {
    for (const fn of [lemmatizer.verb, lemmatizer.noun, lemmatizer.adjective]) {
      const l = fn(word);
      if (l && l !== word) add(l);
    }
  }
  add(word);
  if (lemmatizer) memo.set(word, out);
  return out;
}

/** Noun base form ("leaves" -> "leaf"), or null when the word has no different noun form. */
export function nounLemma(token: string): string | null {
  const word = normalizeToken(token);
  if (!lemmatizer || OVERRIDES[word] || !/^[a-z][a-z'-]*$/.test(word)) return null;
  const n = lemmatizer.noun(word);
  return n && n !== word ? n : null;
}

/** Words after which an ambiguous form is almost always a noun ("the leaves", "his saws"). */
const NOUN_CONTEXT = new Set(['the', 'a', 'an', 'my', 'your', 'his', 'her', 'its', 'our', 'their', 'this', 'that', 'these', 'those', 'some', 'many', 'few', 'several', 'no', 'every', 'each']);

/** Base form using the previous word as a hint: after a determiner, prefer the noun reading. */
export function lemmaInContext(token: string, previous: string | undefined): string {
  if (previous && NOUN_CONTEXT.has(normalizeToken(previous))) {
    const noun = nounLemma(token);
    if (noun) return noun;
  }
  return lemmaOf(token);
}

/** The most likely base form. */
export function lemmaOf(token: string): string {
  return lemmaCandidates(token)[0];
}

/** Base form of a phrase: only the first word is lemmatised ("gave up" -> "give up"). */
export function phraseLemma(words: string[]): string {
  if (words.length === 0) return '';
  const norm = words.map(normalizeToken).filter(Boolean);
  if (norm.length === 0) return '';
  return [lemmaOf(norm[0]), ...norm.slice(1)].join(' ');
}
