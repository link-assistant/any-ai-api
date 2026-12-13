import { describe, it, expect } from 'test-anywhere';

import { createEchoProvider, createProviderRegistry } from '../src/index.js';
import { startServer } from '../src/server.js';

async function withServer(registry, run) {
  const started = await startServer({ registry, port: 0, host: '127.0.0.1' });
  try {
    await run(started);
  } finally {
    await started.close();
  }
}

function echoRegistry() {
  return createProviderRegistry([createEchoProvider()]);
}

function postChat(baseUrl, body) {
  return fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function postResponses(baseUrl, body) {
  return fetch(`${baseUrl}/v1/responses`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('GET /v1/models', () => {
  it('lists the models of every registered provider', async () => {
    await withServer(echoRegistry(), async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/v1/models`);
      expect(response.status).toBe(200);
      const payload = await response.json();
      expect(payload.object).toBe('list');
      expect(payload.data.length).toBe(1);
      expect(payload.data[0].id).toBe('echo');
      expect(payload.data[0].object).toBe('model');
      expect(payload.data[0].owned_by).toBe('echo');
    });
  });

  it('aggregates models from multiple providers', async () => {
    const registry = createProviderRegistry([
      createEchoProvider({ models: ['echo', 'echo-large'] }),
      {
        name: 'custom',
        models: ['custom-1'],
        chatCompletion: () => Promise.resolve({ content: 'ok' }),
      },
    ]);
    await withServer(registry, async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/v1/models`);
      const payload = await response.json();
      expect(payload.data.length).toBe(3);
      expect(payload.data.map((model) => model.id)).toEqual([
        'echo',
        'echo-large',
        'custom-1',
      ]);
    });
  });
});

describe('POST /v1/chat/completions', () => {
  it('echoes the last message back in the OpenAI shape', async () => {
    await withServer(echoRegistry(), async ({ baseUrl }) => {
      const response = await postChat(baseUrl, {
        model: 'echo',
        messages: [
          { role: 'system', content: 'You are helpful.' },
          { role: 'user', content: 'Hello there' },
        ],
      });
      expect(response.status).toBe(200);
      const payload = await response.json();
      expect(payload.object).toBe('chat.completion');
      expect(payload.model).toBe('echo');
      expect(payload.id.startsWith('chatcmpl-')).toBe(true);
      expect(payload.choices.length).toBe(1);
      expect(payload.choices[0].message).toEqual({
        role: 'assistant',
        content: 'Hello there',
      });
      expect(payload.choices[0].finish_reason).toBe('stop');
      expect(payload.usage).toEqual({
        prompt_tokens: 7,
        completion_tokens: 3,
        total_tokens: 10,
      });
    });
  });

  it('rejects a request without a model', async () => {
    await withServer(echoRegistry(), async ({ baseUrl }) => {
      const response = await postChat(baseUrl, {
        messages: [{ role: 'user', content: 'hi' }],
      });
      expect(response.status).toBe(400);
      const payload = await response.json();
      expect(payload.error.type).toBe('invalid_request_error');
      expect(payload.error.message).toContain('model');
    });
  });

  it('rejects empty messages', async () => {
    await withServer(echoRegistry(), async ({ baseUrl }) => {
      const response = await postChat(baseUrl, { model: 'echo', messages: [] });
      expect(response.status).toBe(400);
      const payload = await response.json();
      expect(payload.error.message).toContain('messages');
    });
  });

  it('rejects an unknown message role', async () => {
    await withServer(echoRegistry(), async ({ baseUrl }) => {
      const response = await postChat(baseUrl, {
        model: 'echo',
        messages: [{ role: 'oracle', content: 'hi' }],
      });
      expect(response.status).toBe(400);
      const payload = await response.json();
      expect(payload.error.message).toContain('role');
    });
  });

  it('rejects an unknown model', async () => {
    await withServer(echoRegistry(), async ({ baseUrl }) => {
      const response = await postChat(baseUrl, {
        model: 'does-not-exist',
        messages: [{ role: 'user', content: 'hi' }],
      });
      expect(response.status).toBe(400);
      const payload = await response.json();
      expect(payload.error.type).toBe('model_not_found');
      expect(payload.error.message).toContain('does-not-exist');
    });
  });

  it('rejects malformed JSON', async () => {
    await withServer(echoRegistry(), async ({ baseUrl }) => {
      const response = await postChat(baseUrl, '{not json');
      expect(response.status).toBe(400);
      const payload = await response.json();
      expect(payload.error.message).toContain('Malformed JSON');
    });
  });

  it('rejects a non-object body', async () => {
    await withServer(echoRegistry(), async ({ baseUrl }) => {
      const response = await postChat(baseUrl, '["not", "an", "object"]');
      expect(response.status).toBe(400);
      const payload = await response.json();
      expect(payload.error.message).toContain('JSON object');
    });
  });

  it('reports provider failures as 502', async () => {
    const registry = createProviderRegistry([
      {
        name: 'failing',
        models: ['broken'],
        chatCompletion: () => Promise.reject(new Error('upstream exploded')),
      },
    ]);
    await withServer(registry, async ({ baseUrl }) => {
      const response = await postChat(baseUrl, {
        model: 'broken',
        messages: [{ role: 'user', content: 'hi' }],
      });
      expect(response.status).toBe(502);
      const payload = await response.json();
      expect(payload.error.type).toBe('api_error');
      expect(payload.error.message).toContain('upstream exploded');
    });
  });
});

describe('POST /v1/responses', () => {
  it('echoes a string input in the OpenAI response shape', async () => {
    await withServer(echoRegistry(), async ({ baseUrl }) => {
      const response = await postResponses(baseUrl, {
        model: 'echo',
        instructions: 'You are helpful.',
        input: 'Hello there',
      });
      expect(response.status).toBe(200);
      const payload = await response.json();
      expect(payload.object).toBe('response');
      expect(payload.model).toBe('echo');
      expect(payload.id.startsWith('resp_')).toBe(true);
      expect(payload.status).toBe('completed');
      expect(payload.output.length).toBe(1);
      expect(payload.output[0].type).toBe('message');
      expect(payload.output[0].role).toBe('assistant');
      expect(payload.output[0].content).toEqual([
        { type: 'output_text', text: 'Hello there', annotations: [] },
      ]);
    });
  });

  it('accepts an array of input items and replies with the last one', async () => {
    await withServer(echoRegistry(), async ({ baseUrl }) => {
      const response = await postResponses(baseUrl, {
        model: 'echo',
        input: [
          { role: 'system', content: 'Be brief.' },
          { role: 'user', content: 'Summarize' },
        ],
      });
      expect(response.status).toBe(200);
      const payload = await response.json();
      expect(payload.output[0].content[0].text).toBe('Summarize');
    });
  });

  it('maps usage into the responses token fields', async () => {
    await withServer(echoRegistry(), async ({ baseUrl }) => {
      const response = await postResponses(baseUrl, {
        model: 'echo',
        input: 'hi',
      });
      const payload = await response.json();
      expect(payload.usage.input_tokens).toBeGreaterThan(0);
      expect(payload.usage.output_tokens).toBeGreaterThan(0);
      expect(payload.usage.total_tokens).toBe(
        payload.usage.input_tokens + payload.usage.output_tokens
      );
    });
  });

  it('rejects a request without a model', async () => {
    await withServer(echoRegistry(), async ({ baseUrl }) => {
      const response = await postResponses(baseUrl, { input: 'hi' });
      expect(response.status).toBe(400);
      const payload = await response.json();
      expect(payload.error.type).toBe('invalid_request_error');
      expect(payload.error.message).toContain('model');
    });
  });

  it('rejects an empty input', async () => {
    await withServer(echoRegistry(), async ({ baseUrl }) => {
      const response = await postResponses(baseUrl, {
        model: 'echo',
        input: '',
      });
      expect(response.status).toBe(400);
      const payload = await response.json();
      expect(payload.error.message).toContain('input');
    });
  });

  it('rejects an unknown model', async () => {
    await withServer(echoRegistry(), async ({ baseUrl }) => {
      const response = await postResponses(baseUrl, {
        model: 'does-not-exist',
        input: 'hi',
      });
      expect(response.status).toBe(400);
      const payload = await response.json();
      expect(payload.error.type).toBe('model_not_found');
    });
  });
});

describe('routing', () => {
  it('returns 404 for unknown routes', async () => {
    await withServer(echoRegistry(), async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/v1/unknown`);
      expect(response.status).toBe(404);
      const payload = await response.json();
      expect(payload.error.message).toContain('/v1/unknown');
    });
  });

  it('returns 404 for unsupported methods on known routes', async () => {
    await withServer(echoRegistry(), async ({ baseUrl }) => {
      const response = await fetch(`${baseUrl}/v1/chat/completions`);
      expect(response.status).toBe(404);
    });
  });
});
