/**
 * any-ai-api type definitions.
 */

/** Text or image content part in the OpenAI message shape. */
export interface ChatContentPart {
  type: 'text' | 'image_url';
  text?: string;
  image_url?: { url: string; detail?: 'auto' | 'low' | 'high' };
}

/** Message content: a plain string or an array of content parts. */
export type ChatMessageContent = string | ChatContentPart[];

/** A tool definition forwarded to providers that support tool calling. */
export interface ChatTool {
  type: 'function';
  function: {
    name: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

/** A tool call returned by a provider. */
export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

/** A chat message in the OpenAI request shape. */
export interface ChatMessage {
  role: 'system' | 'developer' | 'user' | 'assistant' | 'tool';
  content: ChatMessageContent;
  name?: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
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
  stop?: string | string[];
  n?: number;
  seed?: number;
  presencePenalty?: number;
  frequencyPenalty?: number;
  logprobs?: boolean;
  topLogprobs?: number;
  reasoningEffort?: string;
  user?: string;
  tools?: ChatTool[];
  toolChoice?: 'auto' | 'none' | 'required' | Record<string, unknown>;
  parallelToolCalls?: boolean;
  responseFormat?: Record<string, unknown>;
  signal?: AbortSignal;
}

/** Result a provider returns for a chat completion request. */
export interface ChatCompletionResult {
  content: string;
  finishReason?: string;
  reasoning?: string;
  toolCalls?: ToolCall[];
  usage?: ChatCompletionUsage;
}

/** Incremental chat completion delta passed to stream consumers. */
export interface ChatCompletionDelta {
  content?: string;
  reasoning?: string;
  toolCalls?: ToolCall[];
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
  chatCompletionStream?: (
    request: ChatCompletionRequest
  ) => AsyncIterable<ChatCompletionDelta>;
  embeddings?: (request: {
    model: string;
    input: string | string[];
    signal?: AbortSignal;
  }) => Promise<{
    data: number[][];
    model: string;
    usage?: ChatCompletionUsage;
  }>;
}

/** Options accepted by createProviderRegistry. */
export interface ProviderRegistryOptions {
  providers?: AiProvider[];
  aliases?: Record<string, string>;
  defaultProvider?: string;
  fallbacks?: Record<string, string[]>;
  modelsCacheTtlMs?: number;
}

/** Registry of AI providers addressable by name and model. */
export interface ProviderRegistry {
  register: (provider: AiProvider) => AiProvider;
  get: (name: string) => AiProvider | null;
  list: () => AiProvider[];
  aliases: Record<string, string>;
  defaultProvider?: string;
  fallbacks: Record<string, string[]>;
  modelsCacheTtlMs: number;
  modelsFor: (
    provider: AiProvider,
    options?: { refresh?: boolean }
  ) => Promise<string[]>;
  safeModelsFor: (
    provider: AiProvider,
    options?: { refresh?: boolean }
  ) => Promise<string[]>;
  clearModelCache: (name?: string) => void;
}

/** Route resolved for a model id: the serving provider plus fallbacks. */
export interface ModelRoute {
  provider: AiProvider;
  model: string;
  fallbacks: AiProvider[];
}

/**
 * Creates a registry of AI providers with alias, wildcard, fallback, and
 * model-cache routing. Registering a provider whose name is already present
 * replaces the previous entry.
 */
export declare function createProviderRegistry(
  providers?: AiProvider[],
  options?: ProviderRegistryOptions
): ProviderRegistry;

/** Lists every model served by a registry, deduplicated. */
export declare function listModels(
  registry: ProviderRegistry
): Promise<string[]>;

/** Lists the models a provider serves (static list or discovery). */
export declare function listProviderModels(
  provider: AiProvider
): Promise<string[]>;

/** Resolves a model id (with `provider/model` prefixes and aliases) to a route. */
export declare function resolveModelRoute(
  registry: ProviderRegistry,
  modelId: string,
  options?: { aliases?: Record<string, string> }
): Promise<ModelRoute | null>;

/** Resolves the provider that serves a model id, or null. */
export declare function resolveModelProvider(
  registry: ProviderRegistry,
  modelId: string
): Promise<AiProvider | null>;

/** Resolves the serving provider plus its fallback chain for a model id. */
export declare function resolveModelCandidates(
  registry: ProviderRegistry,
  modelId: string,
  options?: { fallbacks?: Record<string, string[]> }
): Promise<AiProvider[]>;

/** Options accepted by createEchoProvider. */
export interface EchoProviderOptions {
  models?: string[];
  name?: string;
}

/** Creates the deterministic echo provider (replies with the last message). */
export declare function createEchoProvider(
  options?: EchoProviderOptions
): AiProvider;

/** Auth style for OpenAI-compatible endpoints. */
export type OpenAiAuthStyle = 'bearer' | 'api-key' | 'none';

/** Options accepted by createOpenAiCompatibleProvider. */
export interface OpenAiCompatibleProviderOptions {
  /** Unique provider name; defaults to 'openai-compatible'. */
  name?: string;
  baseUrl: string;
  apiKey?: string;
  auth?: OpenAiAuthStyle;
  apiKeyHeader?: string;
  apiKeyPrefix?: string;
  organization?: string;
  project?: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
  models?: string[];
  modelMap?: (model: string) => string;
  maxTokensField?: 'max_tokens' | 'max_completion_tokens';
  extraBody?: Record<string, unknown>;
  chatPath?: (model: string) => string;
  modelsPath?: string | null;
  embeddingsPath?: (model: string) => string;
  timeoutMs?: number;
  retries?: number;
  allowUnknownModels?: boolean;
  fetch?: typeof fetch;
}

/** Creates a provider backed by an OpenAI-compatible HTTP endpoint. */
export declare function createOpenAiCompatibleProvider(
  options: OpenAiCompatibleProviderOptions
): AiProvider;

/** Options accepted by createAnthropicProvider. */
export interface AnthropicProviderOptions {
  apiKey?: string;
  name?: string;
  baseUrl?: string;
  apiVersion?: string;
  models?: string[];
  maxTokens?: number;
  headers?: Record<string, string>;
  timeoutMs?: number;
  retries?: number;
  allowUnknownModels?: boolean;
  fetch?: typeof fetch;
}

/** Creates a provider for the Anthropic Messages API. */
export declare function createAnthropicProvider(
  options?: AnthropicProviderOptions
): AiProvider;

/** Options accepted by createGoogleProvider. */
export interface GoogleProviderOptions {
  apiKey?: string;
  name?: string;
  baseUrl?: string;
  models?: string[];
  headers?: Record<string, string>;
  timeoutMs?: number;
  retries?: number;
  allowUnknownModels?: boolean;
  fetch?: typeof fetch;
}

/** Creates a provider for the Google Gemini API. */
export declare function createGoogleProvider(
  options?: GoogleProviderOptions
): AiProvider;

/** Options accepted by createAzureOpenAiProvider. */
export interface AzureOpenAiProviderOptions {
  apiKey?: string;
  name?: string;
  endpoint?: string;
  resourceName?: string;
  apiVersion?: string;
  deployments?: Record<string, string> | string[];
  models?: string[];
  headers?: Record<string, string>;
  timeoutMs?: number;
  retries?: number;
  fetch?: typeof fetch;
}

/** Creates a provider for Azure OpenAI deployment routes. */
export declare function createAzureOpenAiProvider(
  options: AzureOpenAiProviderOptions
): AiProvider;

/** One entry of the built-in provider catalog. */
export interface ProviderCatalogEntry {
  id: string;
  label: string;
  kind: 'openai' | 'anthropic' | 'google' | 'azure';
  env: string[];
  requires: string[];
  baseUrl: string;
  docs: string;
  freeTier?: string;
  local: boolean;
}

/** Options accepted by createProviderFromCatalog. */
export interface CatalogProviderOptions {
  env?: Record<string, string>;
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
  fetch?: typeof fetch;
}

/** Options accepted by createProvidersFromEnv. */
export interface ProvidersFromEnvOptions {
  fetch?: typeof fetch;
  includeLocal?: boolean;
  only?: string[];
  timeoutMs?: number;
  retries?: number;
}

/** The built-in provider catalog. */
export declare const PROVIDER_CATALOG: ProviderCatalogEntry[];

/** Creates the catalog provider with the given id. */
export declare function createProviderFromCatalog(
  id: string,
  options?: CatalogProviderOptions
): AiProvider;

/** Creates providers for every credential present in the environment. */
export declare function createProvidersFromEnv(
  env?: Record<string, string>,
  options?: ProvidersFromEnvOptions
): AiProvider[];

/** Lists catalog metadata for docs, CLIs, and UIs. */
export declare function listProviderCatalog(): ProviderCatalogEntry[];

/** Looks up one catalog entry by id. */
export declare function findProviderCatalogEntry(
  id: string
): ProviderCatalogEntry | undefined;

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
  /** How many new matches to wait for before reading; sites that echo the prompt into the answer selector need 2. Default 1. */
  minNew?: number;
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
  /** Site descriptor object, or the id of a shipped descriptor (see SITE_DESCRIPTORS). */
  site: WebAccessSite | string;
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

/** Site descriptors shipped with this package, keyed by the id a session accepts. */
export declare const SITE_DESCRIPTORS: Readonly<Record<string, WebAccessSite>>;

/** Lists the ids of the shipped site descriptors. */
export declare function listSiteDescriptors(): string[];

/** Resolves a session `site` option: a shipped descriptor id, or a descriptor object passed through. */
export declare function resolveSiteDescriptor(
  site: WebAccessSite | string
): WebAccessSite;

/** Telegram Web app URL the session opens. */
export declare const TELEGRAM_WEB_URL: string;

/** Best-effort Telegram Web selectors; every entry is overridable through the `selectors` option. */
export declare const TELEGRAM_SELECTORS: Readonly<{
  composer: string;
  chatEntry: string;
  answer: string;
}>;

/** Normalizes a chat reference (peer id, username, or t.me link) into a value safe to embed in a selector. */
export declare function normalizeTelegramChat(chat: string | number): string;

/** Options accepted by createTelegramAsker. */
export interface TelegramAskerOptions {
  commander: unknown;
  /** Peer id, username, or t.me link of the bot/chat to talk to. */
  chat: string | number;
  /** Overrides for TELEGRAM_SELECTORS (`composer`, `chatEntry`, `answer`, `webUrl`). */
  selectors?: Partial<Record<string, string>>;
  readyTimeout?: number;
  answerTimeout?: number;
  /** New messages to wait for before reading; default 2 (the prompt plus one reply). */
  minNew?: number;
  /** Custom chat-opening step, e.g. search-based navigation for chats missing from the list. */
  openChat?: (commander: unknown, chat: string) => Promise<void>;
}

/** Session returned by createTelegramAsker. */
export type TelegramAsker = BrowserCommanderAsker;

/**
 * Creates an `ask` function that drives Telegram Web through an injected
 * browser-commander commander. Telegram forbids bots messaging other bots, so
 * a user account's web client is the way to reach popular AI bots; a human
 * completes the QR login once in the headed window. Automating Telegram and
 * the bots inside it can violate terms of service — keep volumes low and
 * prefer official APIs.
 */
export declare function createTelegramAsker(
  options: TelegramAskerOptions
): TelegramAsker;

/** Options accepted by launchTelegramSession. */
export interface LaunchTelegramSessionOptions extends Omit<
  TelegramAskerOptions,
  'commander'
> {
  engine?: 'playwright' | 'puppeteer';
  channel?: string;
  headless?: boolean;
  userDataDir?: string;
  restrictions?: string[];
  verbose?: boolean;
}

/** Session returned by launchTelegramSession. */
export type TelegramSession = WebAccessSession;

/**
 * Launches a real browser and returns a Telegram session. Requires the
 * optional browser-commander dependency, imported lazily. The QR login needs
 * a headed window; a persistent userDataDir keeps the login afterwards.
 */
export declare function launchTelegramSession(
  options: LaunchTelegramSessionOptions
): Promise<TelegramSession>;

/** Session returned by the agent-commander asker: one `ask` function. */
export interface AgentCommanderSession {
  ask: (prompt: string) => Promise<string>;
}

/** Options accepted by createAgentCommanderAsker. */
export interface AgentCommanderAskerOptions {
  /** The agent-commander `agent` factory; injected so tests need no browser or CLI. */
  agent: (options: Record<string, unknown>) => {
    start: (options?: Record<string, unknown>) => Promise<unknown>;
    stop: (options?: Record<string, unknown>) => Promise<unknown>;
  };
  /** Agent tool name: 'claude', 'codex', 'opencode', 'qwen', 'gemini', or 'agent'. */
  tool: string;
  workingDirectory?: string;
  model?: string;
  readOnly?: boolean;
  /** Isolation mode: 'none', 'screen', or 'docker'. */
  isolation?: string;
  timeoutMs?: number;
  closeTimeoutMs?: number;
}

/**
 * Creates an `ask` function backed by an injected agent-commander factory.
 * Each prompt is one detached agent run collected with `stop`.
 */
export declare function createAgentCommanderAsker(
  options: AgentCommanderAskerOptions
): AgentCommanderSession;

/**
 * Launches a real agent session. Requires the optional agent-commander
 * dependency (Node 22 or later), imported lazily.
 */
export declare function launchAgentCommanderSession(
  options?: Omit<AgentCommanderAskerOptions, 'agent'>
): Promise<AgentCommanderSession>;

/** Error for Telegram Bot API responses with `ok: false`. */
export declare class TelegramApiError extends Error {
  statusCode?: number;
  errorCode?: number;
  retryAfter?: number;
  constructor(
    message: string,
    details?: {
      statusCode?: number;
      errorCode?: number;
      retryAfter?: number;
      cause?: unknown;
    }
  );
}

/** Splits text into chunks Telegram accepts as a single message. */
export declare function splitTelegramText(
  text: string,
  maxLength?: number
): string[];

/** Extracts the text of an incoming Telegram update, or null. */
export declare function extractUpdateText(update: unknown): string | null;

/** Options accepted by createTelegramClient. */
export interface TelegramClientOptions {
  token: string;
  fetch?: typeof fetch;
  baseUrl?: string;
}

/** Client for the Telegram Bot API over fetch. */
export interface TelegramClient {
  request: (
    method: string,
    params?: Record<string, unknown>
  ) => Promise<unknown>;
  getUpdates: (options?: {
    offset?: number;
    limit?: number;
    timeout?: number;
    allowedUpdates?: string[];
  }) => Promise<unknown[]>;
  sendMessage: (options: {
    chatId: number | string;
    text: string;
    replyToMessageId?: number;
  }) => Promise<unknown>;
  sendChatAction: (options: {
    chatId: number | string;
    action?: string;
  }) => Promise<unknown>;
  setWebhook: (options?: {
    url?: string;
    secretToken?: string;
    allowedUpdates?: string[];
  }) => Promise<unknown>;
  deleteWebhook: (options?: {
    dropPendingUpdates?: boolean;
  }) => Promise<unknown>;
}

/** Creates a dependency-free Telegram Bot API client. */
export declare function createTelegramClient(
  options: TelegramClientOptions
): TelegramClient;

/** Options accepted by createTelegramBot. */
export interface TelegramBotOptions {
  token?: string;
  complete: (
    text: string,
    update: unknown
  ) => Promise<string | { content: string }>;
  client?: TelegramClient;
  pollTimeout?: number;
  allowedUpdates?: string[];
  backoffMs?: number;
  onError?: (error: Error, update: unknown) => void;
}

/** Telegram bot with long-polling and single-update processing. */
export interface TelegramBot {
  start: () => Promise<void>;
  stop: () => void;
  processUpdate: (update: unknown) => Promise<string | null>;
  client: TelegramClient;
}

/** Creates the Telegram bot that answers messages through an injected `complete`. */
export declare function createTelegramBot(
  options: TelegramBotOptions
): TelegramBot;

/** Options accepted by createTelegramWebhookHandler. */
export interface TelegramWebhookHandlerOptions {
  token?: string;
  complete: (
    text: string,
    update: unknown
  ) => Promise<string | { content: string }>;
  secretToken?: string;
  client?: TelegramClient;
  onError?: (error: Error, update: unknown) => void;
}

/** Webhook handler for Telegram push deployments. */
export interface TelegramWebhookHandler {
  handleUpdate: (
    update: unknown,
    context?: { headers?: Record<string, string> }
  ) => Promise<{ ok: boolean }>;
  setWebhook: (options?: {
    url?: string;
    secretToken?: string;
    allowedUpdates?: string[];
  }) => Promise<unknown>;
  deleteWebhook: (options?: {
    dropPendingUpdates?: boolean;
  }) => Promise<unknown>;
}

/** Creates a webhook handler that verifies the secret token and processes updates. */
export declare function createTelegramWebhookHandler(
  options: TelegramWebhookHandlerOptions
): TelegramWebhookHandler;

/** Options accepted by createGatewayBotComplete. */
export interface GatewayBotCompleteOptions {
  registry: unknown;
  model: string;
  fallbacks?: string[];
  systemPrompt?: string;
}

/** Builds the `complete` function that answers bot messages through a registry. */
export declare function createGatewayBotComplete(
  options: GatewayBotCompleteOptions
): (text: string) => Promise<string>;

/** Error thrown for client requests that cannot be served. */
export declare class ChatRequestError extends Error {
  status: number;
  constructor(message: string, status?: number);
}

/** Error carrying provider context, redacted messages, and retry guidance. */
export declare class ProviderError extends Error {
  status?: number;
  type: string;
  code: string;
  retryable: boolean;
  retryAfterMs?: number;
  provider?: string;
  body?: string;
  constructor(
    message: string,
    options?: {
      status?: number;
      type?: string;
      code?: string;
      retryable?: boolean;
      retryAfterMs?: number;
      provider?: string;
      body?: string;
      cause?: Error;
    }
  );
}

/** Options accepted by formatLinksNotation. */
export interface FormatLinksNotationOptions {
  /** Identifier of the root link; defaults to 'root'. */
  id?: string;
}

/**
 * Parses an indented Links Notation document into plain JavaScript values.
 * Links Notation is the portable text format of the associative technology
 * stack (https://github.com/link-assistant/formal-ai).
 */
export declare function parseLinksNotation(
  text: string,
  path?: string
): unknown;

/** Formats a JavaScript value as an indented Links Notation document. */
export declare function formatLinksNotation(
  value: object,
  options?: FormatLinksNotationOptions
): string;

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
