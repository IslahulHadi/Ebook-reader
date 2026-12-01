import { beforeAll, describe, expect, it } from 'vitest';
import { hashString, isLearnableToken, normalizePhrase, normalizeToken } from '../../src/text/normalize';
import { tokenAt, tokenize } from '../../src/text/tokenize';
import { sentenceAt, sentenceSpans } from '../../src/text/sentences';
import { lemmaCandidates, lemmaInContext, lemmaOf, loadLemmatizer, phraseLemma } from '../../src/text/lemma';
import { PhraseIndex } from '../../src/text/phrases';

beforeAll(async () => {
  await loadLemmatizer();
});

describe('normalizeToken', () => {
  it('lower-cases, straightens apostrophes and strips possessives and soft hyphens', () => {
    expect(normalizeToken('Running')).toBe('running');
    expect(normalizeToken('John’s')).toBe('john');
    expect(normalizeToken("dogs'")).toBe('dogs');
    expect(normalizeToken('won­der')).toBe('wonder');
    expect(normalizeToken('don’t')).toBe("don't");
  });
  it('normalises phrases and filters numbers', () => {
    expect(normalizePhrase('  Give   UP ')).toBe('give up');
    expect(isLearnableToken('1984')).toBe(false);
    expect(isLearnableToken('café')).toBe(true);
    expect(hashString('a')).not.toBe(hashString('b'));
  });
});

describe('tokenize', () => {
  it('finds words with offsets', () => {
    const tokens = tokenize('He gave up, didn’t he?');
    expect(tokens.map((t) => t.text)).toEqual(['He', 'gave', 'up', 'didn’t', 'he']);
    expect(tokens[1]).toMatchObject({ start: 3, end: 7, norm: 'gave' });
  });
  it('locates the token under an offset, including the end edge', () => {
    const tokens = tokenize('one two three');
    expect(tokenAt(tokens, 5)).toBe(1);
    expect(tokenAt(tokens, 7)).toBe(1); // just after "two"
    expect(tokenAt(tokens, 3)).toBe(0);
  });
});

describe('sentences', () => {
  it('does not split after titles and initials', () => {
    const text = 'Mr. Brown met Dr. Smith at St. Paul. They talked. J. K. Rowling wrote it.';
    const spans = sentenceSpans(text).map((s) => text.slice(s.start, s.end));
    expect(spans).toEqual(['Mr. Brown met Dr. Smith at St. Paul.', 'They talked.', 'J. K. Rowling wrote it.']);
  });
  it('treats line breaks as spaces and returns the sentence around an offset', () => {
    const text = 'First line\ncontinues here. Second one!';
    const s = sentenceAt(text, text.indexOf('Second'));
    expect(text.slice(s.start, s.end)).toBe('Second one!');
  });
});

describe('lemmas', () => {
  it('maps inflected forms to base forms', () => {
    expect(lemmaOf('ran')).toBe('run');
    expect(lemmaOf('running')).toBe('run');
    expect(lemmaOf('children')).toBe('child');
    expect(lemmaOf('was')).toBe('be');
    expect(lemmaOf('better')).toBe('good');
  });
  it('keeps ambiguous alternatives and the word itself', () => {
    expect(lemmaCandidates('leaves')).toEqual(['leave', 'leaf', 'leaves']);
    expect(lemmaCandidates('saw')).toContain('see');
    expect(lemmaCandidates('saw')).toContain('saw');
  });
  it('prefers the noun reading after a determiner', () => {
    expect(lemmaInContext('leaves', 'the')).toBe('leaf');
    expect(lemmaInContext('leaves', 'she')).toBe('leave');
    expect(lemmaInContext('running', 'the')).toBe('run');
    expect(lemmaInContext('children', 'The')).toBe('child');
  });
  it('lemmatises only the first word of a phrase', () => {
    expect(phraseLemma(['gave', 'up'])).toBe('give up');
    expect(phraseLemma(['Looking', 'forward', 'to'])).toBe('look forward to');
  });
});

describe('PhraseIndex', () => {
  it('matches inflected phrases in a token stream', () => {
    const index = new PhraseIndex(['give up', 'look forward to']);
    const tokens = tokenize('She gave up and was looking forward to it.');
    const matches = index.match(tokens);
    expect(matches.map((m) => m.key)).toEqual(['give up', 'look forward to']);
    expect(tokens[matches[0].from].text).toBe('gave');
  });
});
