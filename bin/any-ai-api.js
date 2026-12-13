#!/usr/bin/env node

/**
 * any-ai-api command line entry point.
 *
 * Starts the OpenAI-compatible gateway from environment variables or a JSON
 * or Links Notation config file, and can list the built-in provider catalog
 * without starting a server.
 */

import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

import {
  createRegistryFromConfig,
  loadConfigFile,
  listenOptionsFromEnv,
  serverOptionsFromEnv,
} from '../src/config.js';
import { listProviderCatalog } from '../src/providers/catalog.js';
import { listModels } from '../src/providers/registry.js';
import { startServer } from '../src/server.js';
import {
  createGatewayBotComplete,
  createTelegramBot,
} from '../src/telegram.js';

function usage() {
  return [
    'Usage: any-ai-api [command] [options]',
    '',
    'Commands:',
    '  serve               Start the OpenAI-compatible API (default)',
    '  telegram            Run a Telegram bot front end (long polling)',
    '  --list-providers    List built-in provider presets and exit',
    '',
    'Options:',
    '  --config <path>     JSON or Links Notation (.lino) config file',
    '  --port <number>     Port to bind (default: PORT or 3000)',
    '  --host <address>    Host to bind (default: HOST or 127.0.0.1)',
    '  --model <id>        Model the Telegram bot serves (default: first registered model)',
    '  --token <bot token> Telegram bot token (default: TELEGRAM_BOT_TOKEN)',
    '  --system-prompt <p> System prompt prepended to every Telegram turn',
    '  --echo              Include the offline echo provider',
    '  --include-local     Include Ollama, LM Studio, llama.cpp, and vLLM',
    '  --api-key <key>     Require this client key (repeatable)',
    '  --cors <origins>    Comma-separated allowed origins, or *',
    '  --rate-limit <m/w>  Max requests per window in ms (e.g. 60/60000)',
    '  --help, -h          Show this help',
    '  --version, -v       Show package version',
    '',
    'Environment:',
    '  Set provider keys such as OPENAI_API_KEY, ANTHROPIC_API_KEY, or',
    '  GOOGLE_API_KEY to enable providers automatically. ANY_AI_API_KEYS',
    '  protects the server; ANY_AI_API_CORS_ORIGINS enables CORS.',
    '  TELEGRAM_BOT_TOKEN enables the telegram command.',
  ].join('\n');
}

function readVersion() {
  const packageUrl = new URL('../package.json', import.meta.url);
  const packageJson = JSON.parse(readFileSync(packageUrl, 'utf8'));
  return packageJson.version;
}

function listProvidersText() {
  const rows = listProviderCatalog().map((entry) => ({
    id: entry.id,
    kind: entry.kind,
    credentials:
      entry.env.length > 0
        ? entry.env.join(' / ')
        : entry.local
          ? '(local, no key)'
          : '(none)',
    baseUrl: entry.baseUrl,
    docs: entry.docs,
  }));
  const header = ['id', 'kind', 'credentials', 'baseUrl', 'docs'];
  const widths = header.map((title, index) =>
    Math.max(
      title.length,
      ...rows.map((row) => String(Object.values(row)[index] ?? '').length)
    )
  );
  const line = (values) =>
    values
      .map((value, index) => String(value).padEnd(widths[index]))
      .join('  ')
      .trimEnd();
  return [
    line(header),
    line(widths.map((width) => '-'.repeat(width))),
    ...rows.map((row) => line(Object.values(row))),
  ].join('\n');
}

function takeValue(argv, index, flag) {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

function parseRateLimit(value) {
  const [max, windowMs] = String(value).split('/');
  const parsed = {
    max: Number(max),
    windowMs: windowMs === undefined ? 60000 : Number(windowMs),
  };
  if (
    !Number.isInteger(parsed.max) ||
    parsed.max <= 0 ||
    !Number.isInteger(parsed.windowMs) ||
    parsed.windowMs <= 0
  ) {
    throw new Error('--rate-limit must look like 60/60000');
  }
  return parsed;
}

function parseArgs(argv) {
  const options = {
    command: 'serve',
    configPath: undefined,
    port: undefined,
    host: undefined,
    model: undefined,
    telegramToken: undefined,
    systemPrompt: undefined,
    echo: false,
    includeLocal: false,
    apiKeys: [],
    cors: undefined,
    rateLimit: undefined,
    help: false,
    version: false,
    listProviders: false,
  };
  const setters = {
    serve: () => {},
    telegram: () => {
      options.command = 'telegram';
    },
    '--help': () => {
      options.help = true;
    },
    '-h': () => {
      options.help = true;
    },
    '--version': () => {
      options.version = true;
    },
    '-v': () => {
      options.version = true;
    },
    '--list-providers': () => {
      options.listProviders = true;
    },
    '--echo': () => {
      options.echo = true;
    },
    '--include-local': () => {
      options.includeLocal = true;
    },
    '--config': (value) => {
      options.configPath = value;
    },
    '--port': (value) => {
      options.port = Number(value);
    },
    '--host': (value) => {
      options.host = value;
    },
    '--model': (value) => {
      options.model = value;
    },
    '--token': (value) => {
      options.telegramToken = value;
    },
    '--system-prompt': (value) => {
      options.systemPrompt = value;
    },
    '--api-key': (value) => {
      options.apiKeys.push(value);
    },
    '--cors': (value) => {
      options.cors = value
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
    },
    '--rate-limit': (value) => {
      options.rateLimit = parseRateLimit(value);
    },
  };
  const takesValue = new Set([
    '--config',
    '--port',
    '--host',
    '--model',
    '--token',
    '--system-prompt',
    '--api-key',
    '--cors',
    '--rate-limit',
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const setter = setters[arg];
    if (!setter) {
      throw new Error(`Unknown argument: ${arg}`);
    }
    if (takesValue.has(arg)) {
      setter(takeValue(argv, index, arg));
      index += 1;
    } else {
      setter();
    }
  }
  return options;
}

function parseConfigServer(config) {
  return config && typeof config.server === 'object' && config.server !== null
    ? config.server
    : {};
}

function buildServerOptions(options, env, config) {
  const fromEnv = serverOptionsFromEnv(env);
  const fromConfig = parseConfigServer(config);
  const apiKeys =
    options.apiKeys.length > 0
      ? options.apiKeys
      : (fromConfig.apiKeys ?? fromEnv.apiKeys);
  return {
    ...fromEnv,
    ...fromConfig,
    ...(apiKeys === undefined ? {} : { apiKeys }),
    ...(options.cors === undefined ? {} : { cors: options.cors }),
    ...(options.rateLimit === undefined
      ? {}
      : { rateLimit: options.rateLimit }),
  };
}

function createLogger({ stdout, stderr }) {
  return {
    info: (fields) => stdout(JSON.stringify(fields)),
    warn: (fields) => stderr(JSON.stringify(fields)),
    error: (fields) => stderr(JSON.stringify(fields)),
  };
}

function parseConfigTelegram(config) {
  return config &&
    typeof config.telegram === 'object' &&
    config.telegram !== null
    ? config.telegram
    : {};
}

async function loadRegistry(options, { env }) {
  const config = options.configPath
    ? await loadConfigFile(options.configPath)
    : {};
  if (options.echo) {
    config.providers = [
      ...(Array.isArray(config.providers) ? config.providers : []),
      { kind: 'echo' },
    ];
  }
  const registry = createRegistryFromConfig(config, {
    env,
    includeLocal: options.includeLocal,
  });
  return { config, registry };
}

const NO_PROVIDERS_MESSAGE =
  'No providers configured. Set OPENAI_API_KEY, ANTHROPIC_API_KEY, GOOGLE_API_KEY, or another provider key, pass --config, or start with --echo for an offline server.';

async function serve(options, { env, stderr, logger }) {
  const { config, registry } = await loadRegistry(options, { env });
  if (registry.list().length === 0) {
    stderr(NO_PROVIDERS_MESSAGE);
    return 1;
  }
  const listen = listenOptionsFromEnv(env);
  const serverOptions = buildServerOptions(options, env, config);
  const started = await startServer({
    registry,
    port: options.port ?? listen.port,
    host: options.host ?? listen.host,
    logger,
    ...serverOptions,
  });
  logger.info({
    event: 'listening',
    baseUrl: started.baseUrl,
    providers: registry.list().map((provider) => provider.name),
    auth: Boolean(serverOptions.apiKeys),
    cors: Boolean(serverOptions.cors),
    rateLimit: serverOptions.rateLimit ?? null,
  });
  const shutdown = async (signal) => {
    logger.info({ event: 'shutdown', signal });
    await started.close();
    process.exitCode = 0;
  };
  process.once('SIGINT', () => {
    shutdown('SIGINT').catch(() => {
      process.exitCode = 1;
    });
  });
  process.once('SIGTERM', () => {
    shutdown('SIGTERM').catch(() => {
      process.exitCode = 1;
    });
  });
  return undefined;
}

async function telegramCommand(options, { env, stderr, logger }) {
  const { config, registry } = await loadRegistry(options, { env });
  const telegramConfig = parseConfigTelegram(config);
  const token =
    options.telegramToken ?? telegramConfig.token ?? env.TELEGRAM_BOT_TOKEN;
  if (typeof token !== 'string' || token === '') {
    stderr(
      'The Telegram bot needs a bot token: pass --token, set telegram.token in the config file, or set TELEGRAM_BOT_TOKEN.'
    );
    return 1;
  }
  if (registry.list().length === 0) {
    stderr(NO_PROVIDERS_MESSAGE);
    return 1;
  }
  let model = options.model ?? telegramConfig.model;
  if (typeof model !== 'string' || model === '') {
    const models = await listModels(registry);
    if (models.length === 0) {
      stderr(
        'No models are registered; the Telegram bot has nothing to serve.'
      );
      return 1;
    }
    model = models[0].id;
  }
  const fallbacks = Array.isArray(telegramConfig.fallbacks)
    ? telegramConfig.fallbacks.filter((entry) => typeof entry === 'string')
    : undefined;
  const complete = createGatewayBotComplete({
    registry,
    model,
    fallbacks,
    systemPrompt: options.systemPrompt ?? telegramConfig.systemPrompt,
  });
  const bot = createTelegramBot({ token, complete });
  logger.info({ event: 'telegram-polling', model });
  process.once('SIGINT', () => {
    bot.stop();
  });
  process.once('SIGTERM', () => {
    bot.stop();
  });
  await bot.start();
  logger.info({ event: 'telegram-stopped' });
  return undefined;
}

/**
 * Run the CLI.
 *
 * @param {string[]} argv - Arguments after the executable
 * @param {object} [io]
 * @param {Record<string,string>} [io.env] - Environment
 * @param {Function} [io.stdout] - Standard output
 * @param {Function} [io.stderr] - Standard error
 * @returns {Promise<number|undefined>} Exit code, or undefined for a server
 */
export function runCli(
  argv,
  { env = process.env, stdout = console.log, stderr = console.error } = {}
) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    stderr(error.message);
    stderr(usage());
    return 1;
  }
  if (options.help) {
    stdout(usage());
    return 0;
  }
  if (options.version) {
    stdout(readVersion());
    return 0;
  }
  if (options.listProviders) {
    stdout(listProvidersText());
    return 0;
  }
  const io = { env, stdout, stderr, logger: createLogger({ stdout, stderr }) };
  if (options.command === 'telegram') {
    return telegramCommand(options, io);
  }
  return serve(options, io);
}

function isCliEntryPoint() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return (
      realpathSync(process.argv[1]) ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isCliEntryPoint()) {
  // runCli answers synchronous commands (--help, --version,
  // --list-providers) with a plain exit code and async commands
  // (serve, telegram) with a promise; the entry point must accept both.
  const result = runCli(process.argv.slice(2));
  if (result instanceof Promise) {
    result.then(
      (code) => {
        if (code !== undefined) {
          process.exitCode = code;
        }
      },
      (error) => {
        console.error(error.message);
        process.exitCode = 1;
      }
    );
  } else if (result !== undefined) {
    process.exitCode = result;
  }
}
