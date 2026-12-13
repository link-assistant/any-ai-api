/**
 * Configuration bootstrap: build a provider registry and server options from
 * environment variables or a configuration file.
 *
 * Configuration files use JSON or Links Notation (`.lino`), the portable text
 * format of the associative technology stack, so deployments stay reviewable.
 *
 * This module is a separate entry point (`./config`) because it reads files.
 * The main library entry stays free of Node built-ins so browser bundlers can
 * consume the provider factories.
 */

import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

import { parseLinksNotation } from './links-notation.js';

import { createProviderRegistry } from './providers/registry.js';
import { createEchoProvider } from './providers/echo.js';
import {
  createProviderFromCatalog,
  createProvidersFromEnv,
  findProviderCatalogEntry,
} from './providers/catalog.js';
import { createOpenAiCompatibleProvider } from './providers/openai-compatible.js';

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);

function readCsv(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    return [];
  }
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function isEnabled(value) {
  return typeof value === 'string' && TRUE_VALUES.has(value.toLowerCase());
}

/**
 * Parse configuration text in the format named by the file extension.
 *
 * @param {string} text - File contents
 * @param {string} path - File path; selects the format and appears in errors
 * @returns {unknown} Parsed configuration
 */
export function parseConfigText(text, path) {
  const extension = extname(path).toLowerCase();
  if (extension === '.json') {
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new Error(`Invalid JSON in ${path}: ${error.message}`, {
        cause: error,
      });
    }
  }
  if (extension === '.lino') {
    return parseLinksNotation(text, path);
  }
  throw new Error(
    `Unsupported configuration file "${path}": use .json or .lino`
  );
}

/**
 * Read a JSON or Links Notation configuration file.
 *
 * @param {string} path - File path
 * @returns {Promise<object>} Parsed configuration
 */
export async function loadConfigFile(path) {
  const text = await readFile(path, 'utf8');
  return parseConfigText(text, path);
}

/**
 * Create one provider described by a config entry.
 *
 * @param {object} entry - Provider configuration
 * @param {object} [options]
 * @param {Record<string,string>} [options.env] - Environment
 * @param {typeof fetch} [options.fetch] - fetch implementation
 * @returns {object} Provider
 */
export function createProviderFromConfig(entry, { env = {}, fetch } = {}) {
  if (!entry || typeof entry !== 'object') {
    throw new TypeError('provider configuration must be an object');
  }
  const kind = entry.kind ?? (entry.id ? 'catalog' : undefined);
  if (kind === 'echo') {
    return createEchoProvider({ models: entry.models });
  }
  if (kind === 'openai-compatible') {
    return createOpenAiCompatibleProvider({
      name: entry.name,
      baseUrl: entry.baseUrl,
      apiKey: entry.apiKey,
      auth: entry.auth,
      apiKeyHeader: entry.apiKeyHeader,
      apiKeyPrefix: entry.apiKeyPrefix,
      organization: entry.organization,
      project: entry.project,
      headers: entry.headers,
      query: entry.query,
      models: entry.models,
      modelMap: entry.modelMap,
      maxTokensField: entry.maxTokensField,
      extraBody: entry.extraBody,
      chatPath: entry.chatPath,
      modelsPath: entry.modelsPath,
      embeddingsPath: entry.embeddingsPath,
      timeoutMs: entry.timeoutMs,
      retries: entry.retries,
      allowUnknownModels: entry.allowUnknownModels,
      fetch,
    });
  }
  if (kind === 'web-access' || kind === 'telegram' || kind === 'agent') {
    throw new TypeError(
      `${kind} providers need an ask function and cannot be created from JSON; construct them in code`
    );
  }
  if (kind === 'catalog') {
    if (!findProviderCatalogEntry(entry.id)) {
      throw new TypeError(`Unknown catalog provider: ${entry.id}`);
    }
    return createProviderFromCatalog(entry.id, {
      env,
      apiKey: entry.apiKey,
      baseUrl: entry.baseUrl,
      models: entry.models,
      deployments: entry.deployments,
      endpoint: entry.endpoint,
      resourceName: entry.resourceName,
      apiVersion: entry.apiVersion,
      headers: entry.headers,
      timeoutMs: entry.timeoutMs,
      retries: entry.retries,
      fetch,
    });
  }
  if (findProviderCatalogEntry(kind)) {
    return createProviderFromCatalog(kind, {
      env,
      apiKey: entry.apiKey,
      baseUrl: entry.baseUrl,
      models: entry.models,
      deployments: entry.deployments,
      endpoint: entry.endpoint,
      resourceName: entry.resourceName,
      apiVersion: entry.apiVersion,
      headers: entry.headers,
      timeoutMs: entry.timeoutMs,
      retries: entry.retries,
      fetch,
    });
  }
  throw new TypeError(
    `Unknown provider kind "${kind}". Use echo, openai-compatible, catalog, or a catalog id.`
  );
}

/**
 * Build a registry from a configuration object, optionally merged with
 * providers discovered from the environment.
 *
 * @param {object} [config]
 * @param {object[]} [config.providers] - Explicit providers
 * @param {Record<string,string>} [config.aliases] - Model aliases
 * @param {Record<string,string[]>} [config.fallbacks] - Fallback chains
 * @param {string} [config.defaultProvider] - Default provider
 * @param {boolean} [config.useEnv] - Merge env providers (default true)
 * @param {object} [options]
 * @param {Record<string,string>} [options.env] - Environment
 * @param {typeof fetch} [options.fetch] - fetch implementation
 * @param {boolean} [options.includeLocal] - Include local providers
 * @returns {object} Provider registry
 */
export function createRegistryFromConfig(config = {}, options = {}) {
  const env = options.env ?? {};
  const explicit = Array.isArray(config.providers)
    ? config.providers.map((entry) =>
        createProviderFromConfig(entry, { env, fetch: options.fetch })
      )
    : [];
  const useEnv = config.useEnv !== false;
  const discovered =
    useEnv && explicit.length === 0
      ? createProvidersFromEnv(env, {
          fetch: options.fetch,
          includeLocal: options.includeLocal,
        })
      : [];
  return createProviderRegistry([...discovered, ...explicit], {
    aliases: config.aliases,
    fallbacks: config.fallbacks,
    defaultProvider: config.defaultProvider,
    modelsCacheTtlMs: config.modelsCacheTtlMs,
  });
}

/**
 * Read server options from environment variables.
 *
 * Supported variables:
 * `ANY_AI_API_KEYS` (comma separated), `ANY_AI_API_CORS_ORIGINS`,
 * `ANY_AI_API_RATE_LIMIT_MAX`, `ANY_AI_API_RATE_LIMIT_WINDOW_MS`,
 * `ANY_AI_API_BODY_LIMIT_BYTES`, `ANY_AI_API_REQUEST_TIMEOUT_MS`,
 * `ANY_AI_API_TRUST_PROXY`.
 *
 * @param {Record<string,string>} [env] - Environment
 * @returns {object} Server options
 */
export function serverOptionsFromEnv(env = {}) {
  const options = {};
  const keys = readCsv(env.ANY_AI_API_KEYS);
  if (keys.length > 0) {
    options.apiKeys = keys;
  }
  const origins = readCsv(env.ANY_AI_API_CORS_ORIGINS);
  if (origins.length > 0) {
    options.cors = origins;
  }
  const rateMax = Number(env.ANY_AI_API_RATE_LIMIT_MAX);
  if (Number.isInteger(rateMax) && rateMax > 0) {
    const windowMs = Number(env.ANY_AI_API_RATE_LIMIT_WINDOW_MS);
    options.rateLimit = {
      max: rateMax,
      windowMs: Number.isInteger(windowMs) && windowMs > 0 ? windowMs : 60000,
    };
  }
  const bodyLimit = Number(env.ANY_AI_API_BODY_LIMIT_BYTES);
  if (Number.isInteger(bodyLimit) && bodyLimit > 0) {
    options.bodyLimitBytes = bodyLimit;
  }
  const timeout = Number(env.ANY_AI_API_REQUEST_TIMEOUT_MS);
  if (Number.isInteger(timeout) && timeout > 0) {
    options.requestTimeoutMs = timeout;
  }
  if (isEnabled(env.ANY_AI_API_TRUST_PROXY)) {
    options.trustProxy = true;
  }
  return options;
}

/**
 * Resolve host and port from environment variables.
 *
 * @param {Record<string,string>} [env] - Environment
 * @returns {{host: string, port: number}} Listen address
 */
export function listenOptionsFromEnv(env = {}) {
  const port = Number(env.PORT);
  return {
    host: env.HOST || '127.0.0.1',
    port: Number.isInteger(port) && port >= 0 ? port : 3000,
  };
}
