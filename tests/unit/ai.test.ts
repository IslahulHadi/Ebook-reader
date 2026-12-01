import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClaudeProvider } from '../../src/ai/claude';

const EXPLANATION = {
  meaningId: 'menyerah',
  simpleDefinition: 'To stop trying.',
  baseForm: 'give up',
  partOfSpeech: 'phrasal verb',
  sentenceTranslation: 'Dia tidak ingin menyerah.',
  explanationId: 'Di sini artinya berhenti berusaha.',
  examples: [{ en: 'Never give up.', id: 'Jangan pernah menyerah.' }],
};

function message(overrides: Record<string, unknown> = {}) {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'text', text: JSON.stringify(EXPLANATION) }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 20 },
    ...overrides,
  };
}

function respond(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'request-id': 'req_1' } });
}

afterEach(() => vi.unstubAllGlobals());

const input = { kind: 'phrase' as const, target: 'give up', sentence: 'He did not want to give up.' };

describe('Claude provider', () => {
  it('sends a structured-output request with refusal fallbacks and parses the answer', async () => {
    const fetchMock = vi.fn().mockResolvedValue(respond(message()));
    vi.stubGlobal('fetch', fetchMock);
    const r = await createClaudeProvider('sk-test', 'claude-opus-5-5').explain(input);
    expect(r).toMatchObject({ ok: true, data: { meaningId: 'menyerah' } });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/messages/);
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe('claude-opus-5-5');
    expect(body.output_config.effort).toBe('low');
    expect(body.output_config.format.type).toBe('json_schema');
    expect(body.fallbacks).toBe('default');
    expect(body.thinking).toBeUndefined();
    expect(body.messages[0].content).toContain('give up');
    const headers = new Headers(init.headers);
    expect(headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    // SDK 1.x sends the API key as a bearer token.
    expect(headers.get('authorization')).toBe('Bearer sk-test');
  });

  it('does not ask for fallbacks on Haiku', async () => {
    const fetchMock = vi.fn().mockResolvedValue(respond(message({ model: 'claude-haiku-5-5' })));
    vi.stubGlobal('fetch', fetchMock);
    await createClaudeProvider('sk-test', 'claude-haiku-5-5').explain(input);
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(body.fallbacks).toBeUndefined();
  });

  it('turns a refusal and API errors into Indonesian messages', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond(message({ stop_reason: 'refusal', content: [] }))));
    expect(await createClaudeProvider('k', 'claude-opus-5-5').explain(input)).toMatchObject({ ok: false, message: expect.stringMatching(/menolak/) });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401)));
    expect(await createClaudeProvider('bad', 'claude-opus-5-5').explain(input)).toMatchObject({ ok: false, message: expect.stringMatching(/API key tidak valid/) });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respond({ type: 'error', error: { type: 'not_found_error', message: 'model' } }, 404)));
    expect(await createClaudeProvider('k', 'claude-opus-5-5').testKey()).toMatchObject({ ok: false, message: expect.stringMatching(/Model tidak ditemukan/) });
  });
});
