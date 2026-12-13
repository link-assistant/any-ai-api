/**
 * Type definitions for the `@link-foundation/example-package-name/config`
 * entry point: environment and configuration-file bootstrap.
 */

import type { AiProvider, ProviderRegistry } from './index.js';

/** Echo provider entry in a configuration file. */
export interface EchoProviderConfig {
  kind: 'echo';
  models?: string[];
}

/** Generic OpenAI-compatible provider entry in a configuration file. */
export interface OpenAiCompatibleProviderConfig {
  kind: 'openai-compatible';
  name?: string;
  baseUrl: string;
  apiKey?: string;
  auth?: 'bearer' | 'api-key' | 'none';
  apiKeyHeader?: string;
  apiKeyPrefix?: string;
  organization?: string;
  project?: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
  models?: string[];
  modelMap?: Record<string, string>;
  maxTokensField?: 'max_tokens' | 'max_completion_tokens';
  extraBody?: Record<string, unknown>;
  timeoutMs?: number;
  retries?: number;
  allowUnknownModels?: boolean;
}

/** Catalog provider entry: `id` names a built-in provider preset. */
export interface CatalogProviderConfig {
  id: string;
  apiKey?: string;
  baseUrl?: string;
  models?: string[];
  deployments?: Record<string, string> | string[];
  endpoint?: string;
  resourceName?: string;
  apiVersion?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  retries?: number;
}

/** One entry of the `providers` list in a configuration file. */
export type ProviderConfig =
  | EchoProviderConfig
  | OpenAiCompatibleProviderConfig
  | CatalogProviderConfig;

/** Rate-limit policy for the API server. */
export interface RateLimitPolicy {
  max: number;
  windowMs: number;
}

/** Server options read from the environment or a configuration file. */
export interface ServerConfigOptions {
  apiKeys?: string[];
  cors?: string[] | false;
  rateLimit?: RateLimitPolicy;
  bodyLimitBytes?: number;
  requestTimeoutMs?: number;
  trustProxy?: boolean;
  logger?: boolean;
  fallbacks?: Record<string, string[]>;
}

/** Gateway configuration as accepted by createRegistryFromConfig. */
export interface GatewayConfig {
  providers?: ProviderConfig[];
  aliases?: Record<string, string>;
  fallbacks?: Record<string, string[]>;
  defaultProvider?: string;
  modelsCacheTtlMs?: number;
  useEnv?: boolean;
  server?: ServerConfigOptions;
}

/** Options accepted by createProviderFromConfig. */
export interface ProviderFromConfigOptions {
  env?: Record<string, string>;
  fetch?: typeof fetch;
}

/** Options accepted by createRegistryFromConfig. */
export interface RegistryFromConfigOptions {
  env?: Record<string, string>;
  fetch?: typeof fetch;
  includeLocal?: boolean;
}

/**
 * Parses configuration text in the format named by the file extension:
 * `.json` or `.lino` (Links Notation).
 */
export declare function parseConfigText(text: string, path: string): unknown;

/** Reads a JSON or Links Notation configuration file. */
export declare function loadConfigFile(path: string): Promise<GatewayConfig>;

/** Builds one provider from a configuration entry. */
export declare function createProviderFromConfig(
  entry: ProviderConfig,
  options?: ProviderFromConfigOptions
): AiProvider;

/** Builds a registry from a configuration object, optionally merged with environment providers. */
export declare function createRegistryFromConfig(
  config?: GatewayConfig,
  options?: RegistryFromConfigOptions
): ProviderRegistry;

/** Reads server options from environment variables. */
export declare function serverOptionsFromEnv(
  env?: Record<string, string>
): ServerConfigOptions;

/** Reads host and port from environment variables. */
export declare function listenOptionsFromEnv(env?: Record<string, string>): {
  host: string;
  port: number;
};
