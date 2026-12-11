/**
 * Type definitions for the `@link-foundation/example-package-name/server`
 * entry point: the OpenAI-compatible HTTP API server.
 */

import type { ProviderRegistry } from './index.js';

/** Server handle returned by createApiServer. */
export interface ApiServerHandle {
  server: import('node:http').Server;
  close: () => Promise<void>;
}

/** Options accepted by createApiServer. */
export interface ApiServerOptions {
  registry: ProviderRegistry;
}

/** Creates the API server without starting it. */
export declare function createApiServer(
  options: ApiServerOptions
): ApiServerHandle;

/** Handle returned by startServer. */
export interface StartedServer extends ApiServerHandle {
  port: number;
  baseUrl: string;
}

/** Options accepted by startServer. */
export interface StartServerOptions {
  registry: ProviderRegistry;
  port?: number;
  host?: string;
}

/** Creates and starts the API server. */
export declare function startServer(
  options: StartServerOptions
): Promise<StartedServer>;
