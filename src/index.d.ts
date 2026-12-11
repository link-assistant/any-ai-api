/**
 * any-ai-api type definitions.
 */

/** A chat message in the OpenAI request shape. */
export interface ChatMessage {
  role: 'system' | 'developer' | 'user' | 'assistant' | 'tool';
  content: string;
}

/** Token usage report in the OpenAI shape. */
export interface ChatCompletionUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

/** Normalized chat completion request passed to providers. */
export interface ChatCompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  topP?: number;
  maxTokens?: number;
}

/** Result a provider returns for a chat completion request. */
export interface ChatCompletionResult {
  content: string;
  finishReason?: string;
  usage?: ChatCompletionUsage;
}

/** An AI provider registered with the API server. */
export interface AiProvider {
  name: string;
  models?: string[];
  listModels?: () => Promise<string[]>;
  chatCompletion: (
    request: ChatCompletionRequest
  ) => Promise<ChatCompletionResult>;
}

/** Registry of AI providers addressable by name. */
export interface ProviderRegistry {
  register: (provider: AiProvider) => AiProvider;
  get: (name: string) => AiProvider | null;
  list: () => AiProvider[];
}

/** Options accepted by createProviderRegistry. */
export interface ProviderRegistryOptions {
  providers?: AiProvider[];
}

/**
 * Creates a registry of AI providers. Registering a provider whose name is
 * already present replaces the previous entry.
 */
export declare function createProviderRegistry(
  providers?: AiProvider[]
): ProviderRegistry;

/** Options accepted by createEchoProvider. */
export interface EchoProviderOptions {
  models?: string[];
}

/** Creates the deterministic echo provider (replies with the last message). */
export declare function createEchoProvider(
  options?: EchoProviderOptions
): AiProvider;

/** Options accepted by createOpenAiCompatibleProvider. */
export interface OpenAiCompatibleProviderOptions {
  baseUrl: string;
  apiKey?: string;
  headers?: Record<string, string>;
  models?: string[];
  fetch?: typeof fetch;
}

/** Creates a provider backed by an OpenAI-compatible HTTP endpoint. */
export declare function createOpenAiCompatibleProvider(
  options: OpenAiCompatibleProviderOptions
): AiProvider;

/** Error thrown for client requests that cannot be served. */
export declare class ChatRequestError extends Error {
  status: number;
  constructor(message: string, status?: number);
}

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

/**
 * Adds two numbers
 * @param a - First number
 * @param b - Second number
 * @returns Sum of a and b
 */
export declare const add: (a: number, b: number) => number;

/**
 * Multiplies two numbers
 * @param a - First number
 * @param b - Second number
 * @returns Product of a and b
 */
export declare const multiply: (a: number, b: number) => number;

/**
 * Delays execution for specified milliseconds
 * @param ms - Milliseconds to wait
 * @returns Promise that resolves after the delay
 */
export declare const delay: (ms: number) => Promise<void>;
