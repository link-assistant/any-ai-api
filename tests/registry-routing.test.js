import { describe, it, expect } from 'test-anywhere';

import {
  createEchoProvider,
  createProviderRegistry,
  listModels,
  resolveModelCandidates,
  resolveModelProvider,
  resolveModelRoute,
} from '../src/index.js';

function provider(name, models) {
  return {
    name,
    models,
    chatCompletion: async () => ({ content: name }),
  };
}

describe('model routing', () => {
  it('routes provider-prefixed ids and strips the prefix', async () => {
    const registry = createProviderRegistry([
      provider('openai', ['gpt-4o']),
      provider('groq', ['llama-3.3-70b']),
    ]);
    const route = await resolveModelRoute(registry, 'groq/llama-3.3-70b');
    expect(route.provider.name).toBe('groq');
    expect(route.model).toBe('llama-3.3-70b');
  });

  it('routes an unknown model under an explicit provider prefix', async () => {
    const registry = createProviderRegistry([
      provider('openrouter', []),
      provider('openai', ['gpt-4o']),
    ]);
    const route = await resolveModelRoute(
      registry,
      'openrouter/meta-llama/llama-3.1-8b-instruct'
    );
    expect(route.provider.name).toBe('openrouter');
    expect(route.model).toBe('meta-llama/llama-3.1-8b-instruct');
  });

  it('expands aliases, including chains, and detects cycles', async () => {
    const registry = createProviderRegistry([provider('openai', ['gpt-4o'])], {
      aliases: { fast: 'quick', quick: 'openai/gpt-4o', loop: 'loop' },
    });
    expect((await resolveModelRoute(registry, 'fast')).model).toBe('gpt-4o');
    expect(await resolveModelRoute(registry, 'loop')).toBe(null);
  });

  it('matches an exact model across providers', async () => {
    const registry = createProviderRegistry([
      provider('a', ['shared']),
      provider('b', ['other']),
    ]);
    expect((await resolveModelRoute(registry, 'shared')).provider.name).toBe(
      'a'
    );
  });

  it('uses a wildcard provider for unknown models', async () => {
    const registry = createProviderRegistry([
      provider('gateway', ['*']),
      provider('openai', ['gpt-4o']),
    ]);
    const route = await resolveModelRoute(registry, 'anything');
    expect(route.provider.name).toBe('gateway');
    expect(route.model).toBe('anything');
  });

  it('routes unknown models to a single permissive provider', async () => {
    const registry = createProviderRegistry([
      {
        ...provider('only', []),
        allowUnknownModels: true,
      },
    ]);
    expect((await resolveModelRoute(registry, 'whatever')).provider.name).toBe(
      'only'
    );
  });

  it('uses the configured default provider', async () => {
    const registry = createProviderRegistry(
      [provider('default', []), provider('other', ['x'])],
      { defaultProvider: 'default' }
    );
    expect((await resolveModelRoute(registry, 'unknown')).provider.name).toBe(
      'default'
    );
  });

  it('returns null when nothing can serve the model', async () => {
    const registry = createProviderRegistry([provider('openai', ['gpt-4o'])]);
    expect(await resolveModelRoute(registry, 'unknown')).toBe(null);
    expect(await resolveModelProvider(registry, 'unknown')).toBe(null);
  });

  it('returns the provider through the backward-compatible helper', async () => {
    const registry = createProviderRegistry([createEchoProvider()]);
    expect((await resolveModelProvider(registry, 'echo')).name).toBe('echo');
  });
});

describe('model discovery cache', () => {
  it('calls listModels once across repeated resolutions', async () => {
    let calls = 0;
    const dynamic = {
      name: 'dynamic',
      listModels: async () => {
        calls += 1;
        return ['dynamic-1'];
      },
      chatCompletion: async () => ({ content: 'ok' }),
    };
    const registry = createProviderRegistry([dynamic]);
    for (let index = 0; index < 5; index += 1) {
      expect(
        (await resolveModelRoute(registry, 'dynamic-1')).provider.name
      ).toBe('dynamic');
    }
    expect(calls).toBe(1);
    registry.clearModelCache();
    await resolveModelRoute(registry, 'dynamic-1');
    expect(calls).toBe(2);
  });

  it('clears the cache when a provider is replaced', async () => {
    let calls = 0;
    const dynamic = {
      name: 'dynamic',
      listModels: async () => {
        calls += 1;
        return [`model-${calls}`];
      },
      chatCompletion: async () => ({ content: 'ok' }),
    };
    const registry = createProviderRegistry([dynamic]);
    await resolveModelRoute(registry, 'model-1');
    registry.register({ ...dynamic, listModels: dynamic.listModels });
    await resolveModelRoute(registry, 'model-2');
    expect(calls).toBe(2);
  });
});

describe('fallback chains', () => {
  it('resolves the primary route followed by fallbacks', async () => {
    const registry = createProviderRegistry(
      [provider('primary', ['shared']), provider('backup', ['shared'])],
      { fallbacks: { shared: ['backup/shared'] } }
    );
    const candidates = await resolveModelCandidates(registry, 'shared');
    expect(candidates.map((candidate) => candidate.provider.name)).toEqual([
      'primary',
      'backup',
    ]);
  });

  it('deduplicates fallbacks and skips self-references', async () => {
    const registry = createProviderRegistry([provider('a', ['shared'])], {
      fallbacks: { shared: ['shared', 'a/shared', 'missing/x'] },
    });
    const candidates = await resolveModelCandidates(registry, 'shared');
    expect(candidates.length).toBe(1);
  });

  it('uses a wildcard fallback chain', async () => {
    const registry = createProviderRegistry(
      [provider('primary', ['one']), provider('backup', ['two'])],
      { fallbacks: { '*': ['backup/two'] } }
    );
    const candidates = await resolveModelCandidates(registry, 'one');
    expect(candidates.map((candidate) => candidate.provider.name)).toEqual([
      'primary',
      'backup',
    ]);
  });
});

describe('model listing', () => {
  it('deduplicates ids and preserves provider order', async () => {
    const registry = createProviderRegistry([
      provider('a', ['shared', 'a-only']),
      provider('b', ['shared', 'b-only']),
    ]);
    expect(await listModels(registry)).toEqual([
      { id: 'shared', provider: 'a' },
      { id: 'a-only', provider: 'a' },
      { id: 'b-only', provider: 'b' },
    ]);
  });

  it('skips a provider whose model discovery fails', async () => {
    const registry = createProviderRegistry([
      {
        name: 'broken',
        listModels: async () => {
          throw new Error('upstream down');
        },
        chatCompletion: async () => ({ content: 'x' }),
      },
      provider('healthy', ['model-1']),
    ]);
    expect(await listModels(registry)).toEqual([
      { id: 'model-1', provider: 'healthy' },
    ]);
  });

  it('hides wildcard markers from the model list', async () => {
    const registry = createProviderRegistry([
      provider('gateway', ['*', 'known']),
    ]);
    expect(await listModels(registry)).toEqual([
      { id: 'known', provider: 'gateway' },
    ]);
  });
});
