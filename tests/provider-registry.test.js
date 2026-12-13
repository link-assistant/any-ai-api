import { describe, it, expect } from 'test-anywhere';

import { createEchoProvider, createProviderRegistry } from '../src/index.js';
import {
  listProviderModels,
  resolveModelProvider,
} from '../src/providers/registry.js';

describe('createProviderRegistry', () => {
  it('registers providers and lists them', () => {
    const echo = createEchoProvider();
    const registry = createProviderRegistry([echo]);
    expect(registry.list().length).toBe(1);
    expect(registry.get('echo')).toBe(echo);
  });

  it('returns null for unknown provider names', () => {
    const registry = createProviderRegistry();
    expect(registry.get('missing')).toBe(null);
    expect(registry.list().length).toBe(0);
  });

  it('replaces a provider registered under an existing name', () => {
    const registry = createProviderRegistry();
    const first = {
      name: 'dup',
      models: ['a'],
      chatCompletion: () => Promise.resolve({ content: 'first' }),
    };
    const second = {
      name: 'dup',
      models: ['a'],
      chatCompletion: () => Promise.resolve({ content: 'second' }),
    };
    registry.register(first);
    registry.register(second);
    expect(registry.list().length).toBe(1);
    expect(registry.get('dup')).toBe(second);
  });

  it('rejects providers without a name or chat completion', () => {
    const registry = createProviderRegistry();
    expect(() => registry.register({ models: ['a'] })).toThrow();
    expect(() =>
      registry.register({ name: 'no-chat', models: ['a'] })
    ).toThrow();
    expect(() => registry.register(null)).toThrow();
  });
});

describe('listProviderModels', () => {
  it('uses a static models array when present', async () => {
    const models = await listProviderModels({ models: ['a', 'b'] });
    expect(models).toEqual(['a', 'b']);
  });

  it('falls back to the async listModels method', async () => {
    const models = await listProviderModels({
      listModels: () => Promise.resolve(['discovered']),
    });
    expect(models).toEqual(['discovered']);
  });

  it('returns an empty list when the provider declares nothing', async () => {
    const models = await listProviderModels({});
    expect(models).toEqual([]);
  });
});

describe('resolveModelProvider', () => {
  it('finds the provider that serves the model', async () => {
    const registry = createProviderRegistry([
      createEchoProvider({ models: ['echo'] }),
      {
        name: 'dynamic',
        listModels: () => Promise.resolve(['dynamic-1']),
        chatCompletion: () => Promise.resolve({ content: 'ok' }),
      },
    ]);
    const echo = await resolveModelProvider(registry, 'echo');
    expect(echo?.name).toBe('echo');
    const dynamic = await resolveModelProvider(registry, 'dynamic-1');
    expect(dynamic?.name).toBe('dynamic');
  });

  it('returns null when no provider serves the model', async () => {
    const registry = createProviderRegistry([createEchoProvider()]);
    expect(await resolveModelProvider(registry, 'other')).toBe(null);
  });
});
