import { describe, it, expect } from 'test-anywhere';

import { createHttpClient } from '../src/providers/http.js';

function jsonResponse(payload, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('createHttpClient', () => {
  it('retries transient failures and returns the successful response', async () => {
    let calls = 0;
    const client = createHttpClient({
      retries: 2,
      retryDelayMs: 1,
      fetch: async () => {
        calls += 1;
        if (calls < 3) {
          return new Response('temporary', { status: 503 });
        }
        return jsonResponse({ ok: true });
      },
    });
    const { payload } = await client.requestJson('https://example.test');
    expect(payload).toEqual({ ok: true });
    expect(calls).toBe(3);
  });

  it('does not retry non-retryable client errors', async () => {
    let calls = 0;
    const client = createHttpClient({
      retries: 3,
      retryDelayMs: 1,
      fetch: async () => {
        calls += 1;
        return new Response('bad request', { status: 400 });
      },
    });
    let message = '';
    try {
      await client.requestJson('https://example.test');
    } catch (error) {
      message = error.message;
    }
    expect(calls).toBe(1);
    expect(message).toContain('400');
    expect(message).toContain('bad request');
  });

  it('honors Retry-After on rate limits', async () => {
    let calls = 0;
    const client = createHttpClient({
      retries: 1,
      retryDelayMs: 5000,
      fetch: async () => {
        calls += 1;
        if (calls === 1) {
          return new Response('slow down', {
            status: 429,
            headers: { 'retry-after': '0' },
          });
        }
        return jsonResponse({ ok: true });
      },
    });
    const started = Date.now();
    const { payload } = await client.requestJson('https://example.test');
    expect(payload).toEqual({ ok: true });
    expect(calls).toBe(2);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('times out a hanging upstream', async () => {
    const client = createHttpClient({
      retries: 0,
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    });
    let code = '';
    let message = '';
    try {
      await client.requestJson('https://example.test');
    } catch (error) {
      code = error.code;
      message = error.message;
    }
    expect(code).toBe('timeout');
    expect(message).toContain('timed out');
  });

  it('redacts credentials from upstream error bodies', async () => {
    const client = createHttpClient({
      retries: 0,
      secrets: ['sk-super-secret'],
      fetch: async () =>
        new Response('invalid key sk-super-secret', { status: 401 }),
    });
    let message = '';
    try {
      await client.requestJson('https://example.test');
    } catch (error) {
      message = error.message;
    }
    expect(message).not.toContain('sk-super-secret');
    expect(message).toContain('[redacted]');
    expect(message).toContain('401');
  });

  it('reports invalid JSON from upstream', async () => {
    const client = createHttpClient({
      retries: 0,
      fetch: async () => new Response('not json', { status: 200 }),
    });
    let code = '';
    try {
      await client.requestJson('https://example.test');
    } catch (error) {
      code = error.code;
    }
    expect(code).toBe('invalid_upstream_response');
  });

  it('aborts when the caller signal fires', async () => {
    const controller = new AbortController();
    const client = createHttpClient({
      retries: 2,
      retryDelayMs: 1,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    });
    const pending = client.requestJson('https://example.test', {
      signal: controller.signal,
    });
    controller.abort();
    let aborted = false;
    try {
      await pending;
    } catch (error) {
      aborted = error.code === 'timeout' || error.name === 'AbortError';
    }
    expect(aborted).toBe(true);
  });

  it('rejects invalid configuration', () => {
    expect(() => createHttpClient({ fetch: 'nope' })).toThrow();
    expect(() => createHttpClient({ timeoutMs: 0 })).toThrow();
    expect(() => createHttpClient({ retries: -1 })).toThrow();
  });
});
