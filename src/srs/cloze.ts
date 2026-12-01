import { normalizeAnswer } from '../text/normalize';
import type { Grade } from './scheduler';

export interface Cloze {
  before: string;
  answer: string;
  after: string;
}

export function makeCloze(sentence: string, start: number, end: number): Cloze {
  const s = Math.max(0, Math.min(start, sentence.length));
  const e = Math.max(s, Math.min(end, sentence.length));
  return { before: sentence.slice(0, s), answer: sentence.slice(s, e), after: sentence.slice(e) };
}

export type AnswerResult = 'correct' | 'almost' | 'wrong';

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/**
 * Exact form (ignoring case) is correct. The base form, or one typo in a longer word, is "almost".
 */
export function checkAnswer(input: string, answer: string, baseForm: string): AnswerResult {
  const got = normalizeAnswer(input);
  const want = normalizeAnswer(answer);
  if (!got) return 'wrong';
  if (got === want) return 'correct';
  if (got === normalizeAnswer(baseForm)) return 'almost';
  if (want.length >= 5 && editDistance(got, want) <= 1) return 'almost';
  return 'wrong';
}

export function suggestedGrade(result: AnswerResult): Grade {
  return result === 'correct' ? 3 : result === 'almost' ? 2 : 1;
}
