import { describe, it, expect } from 'test-anywhere';

import {
  PROVIDER_CATALOG,
  createProviderFromCatalog,
  createProvidersFromEnv,
  findProviderCatalogEntry,
  listProviderCatalog,
} from '../src/index.js';

function response(payload, { status = 200 } = {}) {
  return new Response(
    typeof payload === 'string' ? payload : JSON.stringify(payload),
    {
      status,
      headers: { 'content-type': 'application/json' },
    }
  );
}

describe('provider catalog', () => {
  it('ships a broad catalog with unique ids', () => {
    const ids = PROVIDER_CATALOG.map((entry) => entry.id);
    expect(ids.length).toBeGreaterThanOrEqual(30);
    expect(new Set(ids).size).toBe(ids.length);
    for (const required of [
      'openai',
      'anthropic',
      'google',
      'azure',
      'deepseek',
      'openrouter',
      'groq',
      'ollama',
      'cloudflare',
    ]) {
      expect(ids.includes(required)).toBe(true);
    }
  });

  it('exposes public metadata without implementation details', () => {
    const catalog = listProviderCatalog();
    const openai = catalog.find((entry) => entry.id === 'openai');
    expect(openai.label).toBe('OpenAI');
    expect(openai.env).toEqual(['OPENAI_API_KEY']);
    expect(openai.docs.startsWith('https://')).toBe(true);
    expect(openai.buildBaseUrl).toBe(undefined);
  });

  it('creates an OpenAI-compatible preset with the catalog id as its name', () => {
    const provider = createProviderFromCatalog('groq', {
      env: { GROQ_API_KEY: 'secret' },
      fetch: async () => response({ data: [] }),
    });
    expect(provider.name).toBe('groq');
  });

  it('creates native Anthropic and Google providers', async () => {
    const anthropic = createProviderFromCatalog('anthropic', {
      env: { ANTHROPIC_API_KEY: 'a' },
      fetch: async () => response({ data: [] }),
    });
    const google = createProviderFromCatalog('google', {
      env: { GOOGLE_API_KEY: 'g' },
      fetch: async () => response({ models: [] }),
    });
    expect(anthropic.name).toBe('anthropic');
    expect(google.name).toBe('google');
    expect(await anthropic.listModels()).toEqual([]);
    expect(await google.listModels()).toEqual([]);
  });

  it('rejects unknown catalog ids with a helpful message', () => {
    let message = '';
    try {
      createProviderFromCatalog('not-a-provider', { env: {} });
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain('Unknown provider');
    expect(message).toContain('openai');
  });

  it('builds the Cloudflare account URL from the environment', async () => {
    let requested;
    const provider = createProviderFromCatalog('cloudflare', {
      env: {
        CLOUDFLARE_API_TOKEN: 'token',
        CLOUDFLARE_ACCOUNT_ID: 'account-1',
      },
      fetch: async (url) => {
        requested = String(url);
        return response({ data: [{ id: 'model-1' }] });
      },
    });
    expect(await provider.listModels()).toEqual(['model-1']);
    expect(requested).toContain('/accounts/account-1/ai/v1/models');
  });

  it('builds the link-assistant router URL from the environment', async () => {
    let requested;
    const provider = createProviderFromCatalog('link-assistant', {
      env: {
        LINK_ASSISTANT_TOKEN: 'la_sk_test',
        LINK_ASSISTANT_BASE_URL: 'https://router.example',
      },
      fetch: async (url) => {
        requested = String(url);
        return response({ data: [] });
      },
    });
    await provider.listModels();
    expect(requested).toBe(
      'https://router.example/api/services/openai/v1/models'
    );
  });

  it('adds OpenRouter attribution headers from the environment', async () => {
    let headers;
    const provider = createProviderFromCatalog('openrouter', {
      env: {
        OPENROUTER_API_KEY: 'key',
        OPENROUTER_SITE_URL: 'https://app.example',
        OPENROUTER_APP_NAME: 'Example App',
      },
      fetch: async (_url, init) => {
        headers = init.headers;
        return response({ data: [] });
      },
    });
    await provider.listModels();
    expect(headers['http-referer']).toBe('https://app.example');
    expect(headers['x-title']).toBe('Example App');
    expect(headers.authorization).toBe('Bearer key');
  });
});

describe('environment discovery', () => {
  it('creates one provider per credential present', () => {
    const providers = createProvidersFromEnv({
      OPENAI_API_KEY: 'a',
      ANTHROPIC_API_KEY: 'b',
      GOOGLE_API_KEY: 'c',
    });
    expect(providers.map((provider) => provider.name)).toEqual([
      'openai',
      'anthropic',
      'google',
    ]);
  });

  it('accepts alternate credential variable names', () => {
    const providers = createProvidersFromEnv({
      GEMINI_API_KEY: 'g',
      GH_TOKEN: 'gh',
      HF_TOKEN: 'hf',
    });
    const names = providers.map((provider) => provider.name);
    expect(names).toContain('google');
    expect(names).toContain('github-models');
    expect(names).toContain('huggingface');
  });

  it('ignores local providers unless they are requested', () => {
    expect(
      createProvidersFromEnv({}).map((provider) => provider.name)
    ).not.toContain('ollama');
    const withLocal = createProvidersFromEnv({}, { includeLocal: true });
    const names = withLocal.map((provider) => provider.name);
    expect(names).toContain('ollama');
    expect(names).toContain('lmstudio');
    expect(names).toContain('llamacpp');
    expect(names).toContain('vllm');
  });

  it('honors ANY_AI_API_INCLUDE_LOCAL', () => {
    const providers = createProvidersFromEnv({
      ANY_AI_API_INCLUDE_LOCAL: 'true',
    });
    expect(providers.map((provider) => provider.name)).toContain('ollama');
  });

  it('requires Azure endpoint information in addition to a key', () => {
    expect(
      createProvidersFromEnv({ AZURE_OPENAI_API_KEY: 'key' }).map(
        (provider) => provider.name
      )
    ).not.toContain('azure');
    expect(
      createProvidersFromEnv({
        AZURE_OPENAI_API_KEY: 'key',
        AZURE_OPENAI_ENDPOINT: 'https://resource.openai.azure.com',
      }).map((provider) => provider.name)
    ).toContain('azure');
  });

  it('does not create web-access providers', () => {
    const providers = createProvidersFromEnv(
      { WEB_ACCESS: 'true' },
      { includeLocal: true }
    );
    const names = providers.map((provider) => provider.name);
    expect(names).toContain('ollama');
    expect(names).not.toContain('web-access');
  });

  it('finds catalog entries by id', () => {
    expect(findProviderCatalogEntry('openai').label).toBe('OpenAI');
    expect(findProviderCatalogEntry('missing')).toBe(undefined);
  });
});
