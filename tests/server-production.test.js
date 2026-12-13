import { describe, it, expect } from 'test-anywhere';

import {
  ProviderError,
  createEchoProvider,
  createProviderRegistry,
} from '../src/index.js';
import { createApiServer, startServer } from '../src/server.js';

async function withServer(options, run) {
  const started = await startServer({
    port: 0,
    host: '127.0.0.1',
    ...options,
  });
  try {
    await run(started);
  } finally {
    await started.close();
  }
}

function echoServer(overrides = {}) {
  return {
    registry: createProviderRegistry([createEchoProvider()]),
    ...overrides,
  };
}

function request(baseUrl, path, { method = 'GET', body, headers } = {}) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe('authentication', () => {
  it('accepts a bearer token or x-api-key', async () => {
    await withServer(
      echoServer({ apiKeys: ['secret'] }),
      async ({ baseUrl }) => {
        expect((await request(baseUrl, '/v1/models')).status).toBe(401);
        const bearer = await request(baseUrl, '/v1/models', {
          headers: { authorization: 'Bearer secret' },
        });
        expect(bearer.status).toBe(200);
        const apiKey = await request(baseUrl, '/v1/models', {
          headers: { 'x-api-key': 'secret' },
        });
        expect(apiKey.status).toBe(200);
        const wrong = await request(baseUrl, '/v1/models', {
          headers: { authorization: 'Bearer nope' },
        });
        expect(wrong.status).toBe(401);
      }
    );
  });

  it('supports a custom verifier function', async () => {
    await withServer(
      echoServer({ apiKeys: async (token) => token === 'custom' }),
      async ({ baseUrl }) => {
        const response = await request(baseUrl, '/v1/models', {
          headers: { authorization: 'Bearer custom' },
        });
        expect(response.status).toBe(200);
      }
    );
  });

  it('accepts bearer scheme case and whitespace variations', async () => {
    await withServer(
      echoServer({ apiKeys: ['secret'] }),
      async ({ baseUrl }) => {
        const lowercase = await request(baseUrl, '/v1/models', {
          headers: { authorization: 'bearer secret' },
        });
        expect(lowercase.status).toBe(200);
        const extraSpace = await request(baseUrl, '/v1/models', {
          headers: { authorization: 'Bearer   secret' },
        });
        expect(extraSpace.status).toBe(200);
      }
    );
  });

  it('rejects bearer headers without a separated token', async () => {
    await withServer(
      echoServer({ apiKeys: ['secret'] }),
      async ({ baseUrl }) => {
        const glued = await request(baseUrl, '/v1/models', {
          headers: { authorization: 'Bearersecret' },
        });
        expect(glued.status).toBe(401);
        const bare = await request(baseUrl, '/v1/models', {
          headers: { authorization: 'Bearer' },
        });
        expect(bare.status).toBe(401);
      }
    );
  });
});

describe('CORS', () => {
  it('answers preflight requests', async () => {
    await withServer(
      echoServer({ cors: ['https://app.example'] }),
      async ({ baseUrl }) => {
        const response = await request(baseUrl, '/v1/models', {
          method: 'OPTIONS',
          headers: { origin: 'https://app.example' },
        });
        expect(response.status).toBe(204);
        expect(response.headers.get('access-control-allow-origin')).toBe(
          'https://app.example'
        );
      }
    );
  });

  it('adds headers for allowed origins and skips unknown ones', async () => {
    await withServer(
      echoServer({ cors: ['https://app.example'] }),
      async ({ baseUrl }) => {
        const allowed = await request(baseUrl, '/health', {
          headers: { origin: 'https://app.example' },
        });
        expect(allowed.headers.get('access-control-allow-origin')).toBe(
          'https://app.example'
        );
        const denied = await request(baseUrl, '/health', {
          headers: { origin: 'https://other.example' },
        });
        expect(denied.headers.get('access-control-allow-origin')).toBe(null);
      }
    );
  });

  it('reflects only allowlisted origins when credentials are enabled', async () => {
    await withServer(
      echoServer({
        cors: { origins: ['https://app.example'], credentials: true },
      }),
      async ({ baseUrl }) => {
        const allowed = await request(baseUrl, '/health', {
          headers: { origin: 'https://app.example' },
        });
        expect(allowed.headers.get('access-control-allow-origin')).toBe(
          'https://app.example'
        );
        expect(allowed.headers.get('access-control-allow-credentials')).toBe(
          'true'
        );
        const denied = await request(baseUrl, '/health', {
          headers: { origin: 'https://other.example' },
        });
        expect(denied.headers.get('access-control-allow-origin')).toBe(null);
        expect(denied.headers.get('access-control-allow-credentials')).toBe(
          null
        );
      }
    );
  });

  it('refuses to start with credentialed wildcard CORS', () => {
    expect(() =>
      createApiServer({
        registry: createProviderRegistry([createEchoProvider()]),
        cors: { origins: ['*'], credentials: true },
      })
    ).toThrow(/wildcard/);
  });
});

describe('rate limiting', () => {
  it('returns 429 with retry-after when the budget is spent', async () => {
    await withServer(
      echoServer({ rateLimit: { max: 1, windowMs: 60000 } }),
      async ({ baseUrl }) => {
        const first = await request(baseUrl, '/v1/models');
        expect(first.status).toBe(200);
        expect(first.headers.get('x-ratelimit-remaining')).toBe('0');
        const second = await request(baseUrl, '/v1/models');
        expect(second.status).toBe(429);
        expect(second.headers.get('retry-after')).toBeTruthy();
        const payload = await second.json();
        expect(payload.error.type).toBe('rate_limit_error');
      }
    );
  });
});

describe('request metadata', () => {
  it('propagates a safe request id and replaces unsafe ones', async () => {
    await withServer(echoServer(), async ({ baseUrl }) => {
      const supplied = await request(baseUrl, '/health', {
        headers: { 'x-request-id': 'req-123' },
      });
      expect(supplied.headers.get('x-request-id')).toBe('req-123');
      const rejected = await request(baseUrl, '/health', {
        headers: { 'x-request-id': 'bad id with spaces' },
      });
      expect(rejected.headers.get('x-request-id')).not.toBe(
        'bad id with spaces'
      );
    });
  });

  it('rejects bodies above the configured limit', async () => {
    await withServer(
      echoServer({ bodyLimitBytes: 32 }),
      async ({ baseUrl }) => {
        const response = await request(baseUrl, '/v1/chat/completions', {
          method: 'POST',
          body: {
            model: 'echo',
            messages: [{ role: 'user', content: 'x'.repeat(100) }],
          },
        });
        expect(response.status).toBe(413);
      }
    );
  });
});

describe('models', () => {
  it('filters by provider and retrieves a single model', async () => {
    await withServer(echoServer(), async ({ baseUrl }) => {
      const list = await request(baseUrl, '/v1/models?provider=echo');
      expect(list.status).toBe(200);
      expect((await list.json()).data[0].id).toBe('echo');

      const badFilter = await request(baseUrl, '/v1/models?provider=missing');
      expect(badFilter.status).toBe(400);

      const retrieved = await request(baseUrl, '/v1/models/echo');
      expect(retrieved.status).toBe(200);
      expect((await retrieved.json()).owned_by).toBe('echo');

      const missing = await request(baseUrl, '/v1/models/missing');
      expect(missing.status).toBe(404);
    });
  });
});

describe('embeddings', () => {
  it('serves deterministic echo embeddings', async () => {
    await withServer(echoServer(), async ({ baseUrl }) => {
      const response = await request(baseUrl, '/v1/embeddings', {
        method: 'POST',
        body: { model: 'echo', input: ['a', 'b'], dimensions: 4 },
      });
      expect(response.status).toBe(200);
      const payload = await response.json();
      expect(payload.object).toBe('list');
      expect(payload.data.length).toBe(2);
      expect(payload.data[0].embedding.length).toBe(4);
    });
  });

  it('reports a provider without embeddings support', async () => {
    const registry = createProviderRegistry([
      {
        name: 'chat-only',
        models: ['chat'],
        chatCompletion: async () => ({ content: 'ok' }),
      },
    ]);
    await withServer({ registry }, async ({ baseUrl }) => {
      const response = await request(baseUrl, '/v1/embeddings', {
        method: 'POST',
        body: { model: 'chat', input: 'x' },
      });
      expect(response.status).toBe(400);
      const payload = await response.json();
      expect(payload.error.code).toBe('model_not_supported');
    });
  });
});

describe('streaming', () => {
  it('streams chat completion chunks and usage', async () => {
    await withServer(echoServer(), async ({ baseUrl }) => {
      const response = await request(baseUrl, '/v1/chat/completions', {
        method: 'POST',
        body: {
          model: 'echo',
          messages: [{ role: 'user', content: 'stream me' }],
          stream: true,
          stream_options: { include_usage: true },
        },
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain(
        'text/event-stream'
      );
      const text = await response.text();
      const events = text
        .split('\n\n')
        .filter((block) => block.startsWith('data: '))
        .map((block) => block.slice(6));
      expect(events).toContain('[DONE]');
      const chunks = events
        .filter((event) => event !== '[DONE]')
        .map((event) => JSON.parse(event));
      expect(chunks[0].choices[0].delta.role).toBe('assistant');
      expect(
        chunks.some((chunk) => chunk.choices[0]?.delta.content === 'stream me')
      ).toBe(true);
      const usageChunk = chunks.find((chunk) => chunk.usage);
      expect(usageChunk.choices).toEqual([]);
    });
  });

  it('streams Responses API events', async () => {
    await withServer(echoServer(), async ({ baseUrl }) => {
      const response = await request(baseUrl, '/v1/responses', {
        method: 'POST',
        body: { model: 'echo', input: 'hello', stream: true },
      });
      const text = await response.text();
      expect(text).toContain('event: response.created');
      expect(text).toContain('event: response.output_text.delta');
      expect(text).toContain('event: response.completed');
    });
  });

  it('falls back before the first streamed byte', async () => {
    const failing = {
      name: 'failing',
      models: ['shared'],
      chatCompletion: async () => {
        throw new ProviderError('upstream down', {
          status: 500,
          retryable: true,
        });
      },
    };
    const backup = {
      name: 'backup',
      models: ['shared'],
      chatCompletion: async () => ({ content: 'backup answer' }),
    };
    const registry = createProviderRegistry([failing, backup], {
      fallbacks: { shared: ['backup/shared'] },
    });
    await withServer({ registry }, async ({ baseUrl }) => {
      const response = await request(baseUrl, '/v1/chat/completions', {
        method: 'POST',
        body: {
          model: 'shared',
          messages: [{ role: 'user', content: 'hi' }],
          stream: true,
        },
      });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('backup answer');
    });
  });
});

describe('fallbacks and errors', () => {
  it('falls back when the primary provider fails with a retryable error', async () => {
    const failing = {
      name: 'failing',
      models: ['shared'],
      chatCompletion: async () => {
        throw new ProviderError('upstream down', {
          status: 500,
          retryable: true,
        });
      },
    };
    const backup = {
      name: 'backup',
      models: ['shared'],
      chatCompletion: async () => ({ content: 'backup answer' }),
    };
    const registry = createProviderRegistry([failing, backup], {
      fallbacks: { shared: ['backup/shared'] },
    });
    await withServer({ registry }, async ({ baseUrl }) => {
      const response = await request(baseUrl, '/v1/chat/completions', {
        method: 'POST',
        body: {
          model: 'shared',
          messages: [{ role: 'user', content: 'hi' }],
        },
      });
      expect(response.status).toBe(200);
      expect((await response.json()).choices[0].message.content).toBe(
        'backup answer'
      );
    });
  });

  it('maps provider failures to the OpenAI error shape', async () => {
    const failing = {
      name: 'failing',
      models: ['model'],
      chatCompletion: async () => {
        throw new ProviderError('bad key', {
          status: 401,
          code: 'invalid_api_key',
          retryable: false,
        });
      },
    };
    await withServer(
      { registry: createProviderRegistry([failing]) },
      async ({ baseUrl }) => {
        const response = await request(baseUrl, '/v1/chat/completions', {
          method: 'POST',
          body: { model: 'model', messages: [{ role: 'user', content: 'hi' }] },
        });
        expect(response.status).toBe(502);
        const payload = await response.json();
        expect(payload.error.type).toBe('api_error');
        expect(payload.error.message).toContain('failing');
      }
    );
  });

  it('reports unknown routes and malformed JSON', async () => {
    await withServer(echoServer(), async ({ baseUrl }) => {
      expect((await request(baseUrl, '/nope')).status).toBe(404);
      const malformed = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{not json',
      });
      expect(malformed.status).toBe(400);
      expect((await malformed.json()).error.code).toBe('invalid_json');
    });
  });

  it('serves health and the service index', async () => {
    await withServer(echoServer(), async ({ baseUrl }) => {
      const health = await request(baseUrl, '/health');
      expect((await health.json()).status).toBe('ok');
      const root = await request(baseUrl, '/');
      expect((await root.json()).name).toBe('any-ai-api');
    });
  });
});
