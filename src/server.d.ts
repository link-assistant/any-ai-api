/**
 * Type definitions for the `@link-foundation/example-package-name/server`
 * entry point: the OpenAI-compatible HTTP API server.
 */

import type { ChatTool, ProviderRegistry, ToolCall } from './index.js';
import type { ServerConfigOptions } from './config.js';

/** Server handle returned by createApiServer. */
export interface ApiServerHandle {
  server: import('node:http').Server;
  close: () => Promise<void>;
}

/** Options accepted by createApiServer. */
export interface ApiServerOptions extends ServerConfigOptions {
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
export interface StartServerOptions extends ApiServerOptions {
  port?: number;
  host?: string;
}

/** Creates and starts the API server. */
export declare function startServer(
  options: StartServerOptions
): Promise<StartedServer>;

/** Text or image content part in the wire message shape. */
export interface WireContentPart {
  type: 'text' | 'image_url';
  text?: string;
  image_url?: { url: string; detail?: 'auto' | 'low' | 'high' };
}

/** A chat message in the `/v1/chat/completions` wire shape. */
export interface WireChatMessage {
  role: 'system' | 'developer' | 'user' | 'assistant' | 'tool';
  content: string | WireContentPart[];
  name?: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
}

/** Request body accepted by `/v1/chat/completions`. */
export interface ChatCompletionsRequest {
  model: string;
  messages: WireChatMessage[];
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  max_completion_tokens?: number;
  n?: number;
  stop?: string | string[];
  seed?: number;
  presence_penalty?: number;
  frequency_penalty?: number;
  logprobs?: boolean;
  top_logprobs?: number;
  reasoning_effort?: string;
  user?: string;
  tools?: ChatTool[];
  tool_choice?: 'auto' | 'none' | 'required' | Record<string, unknown>;
  parallel_tool_calls?: boolean;
  response_format?: Record<string, unknown>;
  stream?: boolean;
  stream_options?: { include_usage?: boolean };
}

/** One choice in a `/v1/chat/completions` response. */
export interface ChatCompletionChoice {
  index: number;
  message: {
    role: 'assistant';
    content: string | null;
    tool_calls?: ToolCall[];
    reasoning_content?: string;
  };
  finish_reason: string;
}

/** Response body returned by `/v1/chat/completions`. */
export interface ChatCompletionsResponse {
  id: string;
  object: 'chat.completion';
  created: number;
  model: string;
  choices: ChatCompletionChoice[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

/** One streamed chat completion chunk. */
export interface ChatCompletionChunk {
  id: string;
  object: 'chat.completion.chunk';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    delta: {
      role?: 'assistant';
      content?: string;
      reasoning_content?: string;
      tool_calls?: ToolCall[];
    };
    finish_reason: string | null;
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
  type?: 'message';
}

/** Request body accepted by `/v1/responses`. */
export interface ResponsesRequest {
  model: string;
  input: string | ResponsesInputItem[];
  instructions?: string;
  temperature?: number;
  top_p?: number;
  max_output_tokens?: number;
  tools?: ChatTool[];
  tool_choice?: 'auto' | 'none' | 'required' | Record<string, unknown>;
  text?: { format?: Record<string, unknown> };
  stream?: boolean;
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

/** Request body accepted by `/v1/embeddings`. */
export interface EmbeddingsRequest {
  model: string;
  input: string | string[];
  encoding_format?: 'float' | 'base64';
  dimensions?: number;
  user?: string;
}

/** Response body returned by `/v1/embeddings`. */
export interface EmbeddingsResponse {
  object: 'list';
  model: string;
  data: Array<{ object: 'embedding'; index: number; embedding: number[] }>;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

/** One model entry in `/v1/models` listings. */
export interface ModelEntry {
  id: string;
  object: 'model';
  created: number;
  owned_by: string;
}

/** Response body returned by `/v1/models` and `/v1/models/{model}`. */
export interface ModelsResponse {
  object: 'list';
  data: ModelEntry[];
}
