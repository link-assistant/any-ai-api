import { describe, it, expect } from 'test-anywhere';

import { createAzureOpenAiProvider } from '../src/index.js';

function json(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Azure OpenAI provider', () => {
  it('builds deployment routes with api-key auth and api-version', async () => {
    const requests = [];
    const provider = createAzureOpenAiProvider({
      apiKey: 'azure-key',
      endpoint: 'https://resource.openai.azure.com/',
      apiVersion: '2024-10-21',
      deployments: { 'gpt-4o': 'prod-gpt-4o' },
      fetch: async (url, init) => {
        requests.push({ url: String(url), init });
        return json({
          choices: [{ message: { content: 'Hi' }, finish_reason: 'stop' }],
        });
      },
    });

    expect(provider.name).toBe('azure');
    expect(provider.models).toEqual(['gpt-4o']);

    const result = await provider.chatCompletion({
      model: 'gpt-4o',
      messages: [{ role: 'user', content: 'hello' }],
    });

    const [request] = requests;
    expect(request.url).toBe(
      'https://resource.openai.azure.com/openai/deployments/prod-gpt-4o/chat/completions?api-version=2024-10-21'
    );
    expect(request.init.headers['api-key']).toBe('azure-key');
    expect(request.init.headers.authorization).toBe(undefined);
    const body = JSON.parse(request.init.body);
    expect(body.model).toBe('prod-gpt-4o');
    expect(body.messages).toEqual([{ role: 'user', content: 'hello' }]);
    expect(result.content).toBe('Hi');
  });

  it('accepts a resource name and a deployment list', () => {
    const provider = createAzureOpenAiProvider({
      apiKey: 'key',
      resourceName: 'my-resource',
      deployments: ['chat', 'embed'],
    });
    expect(provider.models).toEqual(['chat', 'embed']);
    // Deployment models are static, so no /models discovery method is exposed.
    expect(provider.listModels).toBe(undefined);
  });

  it('uses the deployment route for embeddings', async () => {
    let captured;
    const provider = createAzureOpenAiProvider({
      apiKey: 'key',
      endpoint: 'https://r.openai.azure.com',
      fetch: async (url, init) => {
        captured = { url: String(url), init };
        return json({ data: [{ embedding: [0.1] }], model: 'embed' });
      },
    });
    const result = await provider.embeddings({
      model: 'embed',
      input: 'hello',
    });
    expect(captured.url).toBe(
      'https://r.openai.azure.com/openai/deployments/embed/embeddings?api-version=2024-10-21'
    );
    expect(result.data).toEqual([{ embedding: [0.1] }]);
  });

  it('requires an endpoint or resource name', () => {
    expect(() => createAzureOpenAiProvider({ apiKey: 'key' })).toThrow();
  });

  it('routes unknown models through the default deployment name', async () => {
    let url;
    const provider = createAzureOpenAiProvider({
      apiKey: 'key',
      endpoint: 'https://r.openai.azure.com',
      fetch: async (target) => {
        url = String(target);
        return json({
          choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
        });
      },
    });
    await provider.chatCompletion({
      model: 'custom-deployment',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(url).toContain('/deployments/custom-deployment/chat/completions');
  });
});
