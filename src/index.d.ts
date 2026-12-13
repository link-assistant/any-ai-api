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

/** Result an `ask` function resolves to for a web-access provider. */
export interface WebAccessAskResult {
  content: string;
  finishReason?: string;
  usage?: ChatCompletionUsage;
}

/** Options accepted by createWebAccessProvider. */
export interface WebAccessProviderOptions {
  name: string;
  models?: string[];
  ask: (prompt: string) => Promise<string | WebAccessAskResult>;
}

/**
 * Creates a provider that answers chat completions by driving a web page
 * through an injected `ask` function. Prefer official API access whenever a
 * key or free tier is available; automating a website can violate its terms.
 */
export declare function createWebAccessProvider(
  options: WebAccessProviderOptions
): AiProvider;

/** Describes how to drive a specific web AI page. */
export interface WebAccessSite {
  url: string;
  composer: string;
  /** Selector of the control that submits the prompt, or `'enter'` to press the Enter key. */
  submit?: string;
  /** Selector matching assistant messages; the newest match is read. Pages that replace messages instead of appending them should use readAnswer. */
  answer?: string;
  readAnswer?: (commander: unknown) => Promise<string>;
  readyTimeout?: number;
  answerTimeout?: number;
}

/** Session returned by createBrowserCommanderAsker. */
export interface BrowserCommanderAsker {
  ask: (prompt: string) => Promise<string>;
  open: () => Promise<void>;
}

/** Options accepted by createBrowserCommanderAsker. */
export interface BrowserCommanderAskerOptions {
  commander: unknown;
  site: WebAccessSite;
}

/**
 * Creates an `ask` function backed by an injected browser-commander commander.
 * The commander is injected so the flow can be tested without a real browser.
 */
export declare function createBrowserCommanderAsker(
  options: BrowserCommanderAskerOptions
): BrowserCommanderAsker;

/** Options accepted by launchWebAccessSession. */
export interface LaunchWebAccessSessionOptions {
  site: WebAccessSite;
  engine?: 'playwright' | 'puppeteer';
  channel?: string;
  headless?: boolean;
  userDataDir?: string;
  /** browser-commander restriction ids; defaults to ['basic-password-store'] so no libsecret/KWallet unlock dialog can stall automation. */
  restrictions?: string[];
  verbose?: boolean;
}

/** Session returned by launchWebAccessSession. */
export interface WebAccessSession extends BrowserCommanderAsker {
  page: unknown;
  close: () => Promise<void>;
  commander: unknown;
}

/**
 * Launches a real browser and returns a web-access session. Requires the
 * optional browser-commander dependency, imported lazily. A headed browser is
 * needed so a human can complete login or a CAPTCHA.
 */
export declare function launchWebAccessSession(
  options?: LaunchWebAccessSessionOptions
): Promise<WebAccessSession>;

/** Error thrown for client requests that cannot be served. */
export declare class ChatRequestError extends Error {
  status: number;
  constructor(message: string, status?: number);
}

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
