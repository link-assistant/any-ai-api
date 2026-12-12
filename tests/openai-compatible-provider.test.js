import { describe, it, expect } from 'test-anywhere';

import { createOpenAiCompatibleProvider } from '../src/index.js';

function recordingFetch(payload, { ok = true, status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return {
      ok,
      status,
      text: async () =>
        typeof payload === 'string' ? payload : JSON.stringify(payload),
    };
  };
  return { fetchImpl, calls };
}

const chatPayload = {
  choices: [
    {
      message: { role: 'assistant', content: 'Hello from upstream' },
      finish_reason: 'stop',
    },
  ],
  usage: { prompt_tokens: 5, completion_tokens: 4, total_tokens: 9 },
};

const chatRequest = {
  model: 'test-model',
  messages: [{ role: 'user', content: 'hi' }],
};

describe('openai-compatible provider', () => {
  it('requires a baseUrl', () => {
    expect(() => createOpenAiCompatibleProvider({})).toThrow();
    expect(() => createOpenAiCompatibleProvider({ baseUrl: '' })).toThrow();
  });

  it('proxies chat completions and maps the upstream result', async () => {
    const { fetchImpl, calls } = recordingFetch(chatPayload);
    const provider = createOpenAiCompatibleProvider({
      baseUrl: 'https://upstream.example/v1',
      fetch: fetchImpl,
    });
    const result = await provider.chatCompletion(chatRequest);
    expect(result).toEqual({
      content: 'Hello from upstream',
      finishReason: 'stop',
      usage: { prompt_tokens: 5, completion_tokens: 4, total_tokens: 9 },
    });
    expect(calls[0].url).toBe('https://upstream.example/v1/chat/completions');
    expect(calls[0].options.method).toBe('POST');
  });

  it('forwards optional sampling parameters', async () => {
    const { fetchImpl, calls } = recordingFetch(chatPayload);
    const provider = createOpenAiCompatibleProvider({
      baseUrl: 'https://upstream.example/v1',
      fetch: fetchImpl,
    });
    await provider.chatCompletion({
      ...chatRequest,
      temperature: 0.5,
      topP: 0.9,
      maxTokens: 100,
    });
    expect(JSON.parse(calls[0].options.body)).toEqual({
      model: 'test-model',
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.5,
      top_p: 0.9,
      max_tokens: 100,
    });
  });

  it('sends bearer authentication only when an API key is set', async () => {
    const withKey = recordingFetch(chatPayload);
    const authenticated = createOpenAiCompatibleProvider({
      baseUrl: 'https://upstream.example/v1',
      apiKey: 'secret',
      fetch: withKey.fetchImpl,
    });
    await authenticated.chatCompletion(chatRequest);
    expect(withKey.calls[0].options.headers.authorization).toBe(
      'Bearer secret'
    );

    const withoutKey = recordingFetch(chatPayload);
    const anonymous = createOpenAiCompatibleProvider({
      baseUrl: 'https://upstream.example/v1',
      fetch: withoutKey.fetchImpl,
    });
    await anonymous.chatCompletion(chatRequest);
    expect(withoutKey.calls[0].options.headers.authorization).toBe(undefined);
  });

  it('strips trailing slashes from the baseUrl', async () => {
    const { fetchImpl, calls } = recordingFetch(chatPayload);
    const provider = createOpenAiCompatibleProvider({
      baseUrl: 'https://upstream.example/v1///',
      fetch: fetchImpl,
    });
    await provider.chatCompletion(chatRequest);
    expect(calls[0].url).toBe('https://upstream.example/v1/chat/completions');
  });

  it('throws with the upstream status when the request fails', async () => {
    const { fetchImpl } = recordingFetch('rate limited', {
      ok: false,
      status: 429,
    });
    const provider = createOpenAiCompatibleProvider({
      baseUrl: 'https://upstream.example/v1',
      fetch: fetchImpl,
    });
    let message = '';
    try {
      await provider.chatCompletion(chatRequest);
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain('429');
    expect(message).toContain('rate limited');
  });

  it('throws when the upstream response contains no choices', async () => {
    const { fetchImpl } = recordingFetch({ choices: [] });
    const provider = createOpenAiCompatibleProvider({
      baseUrl: 'https://upstream.example/v1',
      fetch: fetchImpl,
    });
    let message = '';
    try {
      await provider.chatCompletion(chatRequest);
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain('no choices');
  });

  it('discovers models from the upstream /models endpoint', async () => {
    const { fetchImpl, calls } = recordingFetch({
      data: [{ id: 'upstream-a' }, { id: 'upstream-b' }, { id: 42 }],
    });
    const provider = createOpenAiCompatibleProvider({
      baseUrl: 'https://upstream.example/v1',
      fetch: fetchImpl,
    });
    expect(typeof provider.listModels).toBe('function');
    expect(await provider.listModels()).toEqual(['upstream-a', 'upstream-b']);
    expect(calls[0].url).toBe('https://upstream.example/v1/models');
    expect(calls[0].options.method).toBe('GET');
  });

  it('uses a static model list when one is provided', async () => {
    const { fetchImpl } = recordingFetch(chatPayload);
    const provider = createOpenAiCompatibleProvider({
      baseUrl: 'https://upstream.example/v1',
      models: ['fixed-model'],
      fetch: fetchImpl,
    });
    expect(provider.models).toEqual(['fixed-model']);
    expect(provider.listModels).toBe(undefined);
  });
});

describe('openai-compatible provider against a router gateway', () => {
  const routerBase = 'https://router.example.internal/api/services/openai/v1';

  it('posts chat completions to the router canonical route', async () => {
    const { fetchImpl, calls } = recordingFetch(chatPayload);
    const provider = createOpenAiCompatibleProvider({
      baseUrl: routerBase,
      apiKey: 'la_sk_test_token',
      fetch: fetchImpl,
    });
    const result = await provider.chatCompletion(chatRequest);
    expect(result.content).toBe('Hello from upstream');
    expect(calls[0].url).toBe(`${routerBase}/chat/completions`);
    expect(calls[0].options.headers.authorization).toBe(
      'Bearer la_sk_test_token'
    );
  });

  it('discovers the router catalog from the canonical /models route', async () => {
    const { fetchImpl, calls } = recordingFetch({
      data: [{ id: 'deepseek/deepseek-chat' }, { id: 'openai/gpt-4o-mini' }],
    });
    const provider = createOpenAiCompatibleProvider({
      baseUrl: routerBase,
      apiKey: 'la_sk_test_token',
      fetch: fetchImpl,
    });
    expect(await provider.listModels()).toEqual([
      'deepseek/deepseek-chat',
      'openai/gpt-4o-mini',
    ]);
    expect(calls[0].url).toBe(`${routerBase}/models`);
  });
});
