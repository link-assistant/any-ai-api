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

/** A chat message in the `/v1/chat/completions` wire shape. */
export interface WireChatMessage {
  role: 'system' | 'developer' | 'user' | 'assistant' | 'tool';
  content: string;
}

/** Request body accepted by `/v1/chat/completions`. */
export interface ChatCompletionsRequest {
  model: string;
  messages: WireChatMessage[];
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
}

/** Response body returned by `/v1/chat/completions`. */
export interface ChatCompletionsResponse {
  id: string;
  object: 'chat.completion';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: { role: 'assistant'; content: string };
    finish_reason: string;
  }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

/** An input item in the `/v1/responses` wire shape. */
export interface ResponsesInputItem {
  role?: 'system' | 'developer' | 'user' | 'assistant' | 'tool';
  content: string | Array<string | { type: string; text: string }>;
}

/** Request body accepted by `/v1/responses`. */
export interface ResponsesRequest {
  model: string;
  input: string | ResponsesInputItem[];
  instructions?: string;
  temperature?: number;
  top_p?: number;
  max_output_tokens?: number;
}

/** Response body returned by `/v1/responses`. */
export interface ResponsesResponse {
  id: string;
  object: 'response';
  created_at: number;
  status: 'completed' | 'incomplete';
  model: string;
  output: Array<{
    id: string;
    type: 'message';
    role: 'assistant';
    content: Array<{
      type: 'output_text';
      text: string;
      annotations: unknown[];
    }>;
  }>;
  incomplete_details?: { reason: string };
  usage?: {
    input_tokens: number;
    output_tokens: number;
    total_tokens: number;
  };
}
