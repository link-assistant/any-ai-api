import { describe, it, expect } from 'test-anywhere';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createProviderFromConfig,
  createRegistryFromConfig,
  listenOptionsFromEnv,
  loadConfigFile,
  serverOptionsFromEnv,
} from '../src/config.js';
import { runCli } from '../bin/any-ai-api.js';

function collector() {
  const lines = [];
  return {
    lines,
    write: (line) => lines.push(line),
  };
}

describe('configuration', () => {
  it('builds a registry from explicit providers', () => {
    const registry = createRegistryFromConfig({
      providers: [{ kind: 'echo', models: ['one', 'two'] }],
      aliases: { fast: 'echo' },
    });
    expect(registry.list().map((provider) => provider.name)).toEqual(['echo']);
    expect(registry.aliases).toEqual({ fast: 'echo' });
  });

  it('creates a generic OpenAI-compatible provider from config', () => {
    const provider = createProviderFromConfig(
      {
        kind: 'openai-compatible',
        name: 'custom',
        baseUrl: 'https://example.test/v1',
        apiKey: 'k',
        models: ['m1'],
        auth: 'api-key',
      },
      { env: {} }
    );
    expect(provider.name).toBe('custom');
    expect(provider.models).toEqual(['m1']);
  });

  it('creates a catalog provider by id or by catalog kind', () => {
    const byId = createProviderFromConfig(
      { id: 'openai' },
      { env: { OPENAI_API_KEY: 'k' } }
    );
    const byKind = createProviderFromConfig(
      { kind: 'groq' },
      { env: { GROQ_API_KEY: 'k' } }
    );
    expect(byId.name).toBe('openai');
    expect(byKind.name).toBe('groq');
  });

  it('rejects unknown provider kinds and web-access config', () => {
    expect(() =>
      createProviderFromConfig({ kind: 'unknown' }, { env: {} })
    ).toThrow(/Unknown provider kind/);
    expect(() =>
      createProviderFromConfig({ kind: 'web-access' }, { env: {} })
    ).toThrow(/web-access/);
    expect(() =>
      createProviderFromConfig({ kind: 'telegram' }, { env: {} })
    ).toThrow(/telegram providers need an ask function/);
    expect(() =>
      createProviderFromConfig({ kind: 'agent' }, { env: {} })
    ).toThrow(/agent providers need an ask function/);
  });

  it('discovers environment providers when no explicit list is given', () => {
    const registry = createRegistryFromConfig(
      { useEnv: true },
      { env: { OPENAI_API_KEY: 'k', GROQ_API_KEY: 'g' } }
    );
    expect(registry.list().map((provider) => provider.name)).toEqual([
      'openai',
      'groq',
    ]);
  });
});

describe('configuration files', () => {
  it('reads JSON config files and reports invalid JSON', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'any-ai-api-config-'));
    try {
      const good = join(directory, 'good.json');
      await writeFile(good, JSON.stringify({ providers: [] }), 'utf8');
      expect(await loadConfigFile(good)).toEqual({ providers: [] });

      const bad = join(directory, 'bad.json');
      await writeFile(bad, '{not json', 'utf8');
      let error;
      try {
        await loadConfigFile(bad);
      } catch (caught) {
        error = caught;
      }
      expect(error.message).toContain('Invalid JSON');
      expect(error.cause).toBeTruthy();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('reads Links Notation config files', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'any-ai-api-config-'));
    try {
      const lino = join(directory, 'gateway.lino');
      await writeFile(
        lino,
        [
          'config:',
          '  useEnv false',
          '  providers providers_link',
          '  port 3000',
          '',
          'providers_link:',
          '  provider_echo',
          '',
          'provider_echo:',
          '  kind echo',
          '  models models_link',
          '',
          'models_link:',
          '  one',
          '  two',
        ].join('\n'),
        'utf8'
      );
      expect(await loadConfigFile(lino)).toEqual({
        useEnv: false,
        providers: [{ kind: 'echo', models: ['one', 'two'] }],
        port: 3000,
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('rejects configuration files with unsupported extensions', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'any-ai-api-config-'));
    try {
      const yaml = join(directory, 'gateway.yaml');
      await writeFile(yaml, 'providers: []', 'utf8');
      let error;
      try {
        await loadConfigFile(yaml);
      } catch (caught) {
        error = caught;
      }
      expect(error.message).toContain('Unsupported configuration file');
      expect(error.message).toContain('.json or .lino');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('environment options', () => {
  it('reads server options from the environment', () => {
    const options = serverOptionsFromEnv({
      ANY_AI_API_KEYS: 'a, b',
      ANY_AI_API_CORS_ORIGINS: 'https://one.example,https://two.example',
      ANY_AI_API_RATE_LIMIT_MAX: '10',
      ANY_AI_API_RATE_LIMIT_WINDOW_MS: '30000',
      ANY_AI_API_BODY_LIMIT_BYTES: '2048',
      ANY_AI_API_REQUEST_TIMEOUT_MS: '5000',
      ANY_AI_API_TRUST_PROXY: 'true',
    });
    expect(options).toEqual({
      apiKeys: ['a', 'b'],
      cors: ['https://one.example', 'https://two.example'],
      rateLimit: { max: 10, windowMs: 30000 },
      bodyLimitBytes: 2048,
      requestTimeoutMs: 5000,
      trustProxy: true,
    });
    expect(serverOptionsFromEnv({})).toEqual({});
  });

  it('reads host and port from the environment', () => {
    expect(listenOptionsFromEnv({ PORT: '8080', HOST: '0.0.0.0' })).toEqual({
      host: '0.0.0.0',
      port: 8080,
    });
    expect(listenOptionsFromEnv({})).toEqual({
      host: '127.0.0.1',
      port: 3000,
    });
    expect(listenOptionsFromEnv({ PORT: 'not-a-number' }).port).toBe(3000);
  });
});

describe('CLI', () => {
  it('prints usage for --help', async () => {
    const out = collector();
    const err = collector();
    const code = await runCli(['--help'], {
      env: {},
      stdout: out.write,
      stderr: err.write,
    });
    expect(code).toBe(0);
    expect(out.lines.join('\n')).toContain('Usage: any-ai-api');
    expect(err.lines).toEqual([]);
  });

  it('prints the package version', async () => {
    const out = collector();
    const code = await runCli(['--version'], {
      env: {},
      stdout: out.write,
      stderr: () => {},
    });
    expect(code).toBe(0);
    expect(out.lines[0]).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('lists the provider catalog', async () => {
    const out = collector();
    const code = await runCli(['--list-providers'], {
      env: {},
      stdout: out.write,
      stderr: () => {},
    });
    expect(code).toBe(0);
    const text = out.lines.join('\n');
    expect(text).toContain('openai');
    expect(text).toContain('anthropic');
    expect(text).toContain('ollama');
  });

  it('rejects unknown arguments with usage', async () => {
    const out = collector();
    const err = collector();
    const code = await runCli(['--not-a-flag'], {
      env: {},
      stdout: out.write,
      stderr: err.write,
    });
    expect(code).toBe(1);
    expect(err.lines.join('\n')).toContain('Unknown argument');
    expect(err.lines.join('\n')).toContain('Usage: any-ai-api');
  });
});
