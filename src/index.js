/**
 * any-ai-api module entry point.
 *
 * Serves an OpenAI-compatible chat completions API backed by pluggable AI
 * providers. The original template helpers (`add`, `multiply`, `delay`) are
 * kept so existing examples and tests continue to work during the transition.
 *
 * This entry point is browser-safe: it exports provider factories and pure
 * helpers only. The HTTP server lives in `./server`, and file-based
 * configuration lives in `./config`.
 */

/**
 * Example function that adds two numbers
 * @param {number} a - First number
 * @param {number} b - Second number
 * @returns {number} Sum of a and b
 */
export const add = (a, b) => a + b;

/**
 * Example function that multiplies two numbers
 * @param {number} a - First number
 * @param {number} b - Second number
 * @returns {number} Product of a and b
 */
export const multiply = (a, b) => a * b;

/**
 * Example async function
 * @param {number} ms - Milliseconds to wait
 * @returns {Promise<void>}
 */
export const delay = (ms) =>
  new Promise((resolve) => globalThis.setTimeout(resolve, ms));

export { ChatRequestError } from './chat-completion.js';
export {
  buildEmbeddingsResponse,
  validateEmbeddingsRequest,
} from './embeddings.js';
export { ProviderError } from './providers/errors.js';
export { createEchoProvider } from './providers/echo.js';
export { createOpenAiCompatibleProvider } from './providers/openai-compatible.js';
export { createAnthropicProvider } from './providers/anthropic.js';
export { createGoogleProvider } from './providers/google.js';
export { createAzureOpenAiProvider } from './providers/azure-openai.js';
export {
  PROVIDER_CATALOG,
  createProviderFromCatalog,
  createProvidersFromEnv,
  findProviderCatalogEntry,
  listProviderCatalog,
} from './providers/catalog.js';
export {
  createProviderRegistry,
  listModels,
  listProviderModels,
  resolveModelCandidates,
  resolveModelProvider,
  resolveModelRoute,
} from './providers/registry.js';
export { createWebAccessProvider } from './providers/web-access.js';
export {
  SITE_DESCRIPTORS,
  listSiteDescriptors,
  resolveSiteDescriptor,
} from './providers/site-descriptors.js';
export {
  createBrowserCommanderAsker,
  launchWebAccessSession,
} from './providers/browser-commander-session.js';
export {
  TELEGRAM_SELECTORS,
  TELEGRAM_WEB_URL,
  createTelegramAsker,
  launchTelegramSession,
  normalizeTelegramChat,
} from './providers/telegram-session.js';
export {
  createAgentCommanderAsker,
  launchAgentCommanderSession,
} from './providers/agent-commander-session.js';
export {
  TelegramApiError,
  createGatewayBotComplete,
  createTelegramBot,
  createTelegramClient,
  createTelegramWebhookHandler,
  extractUpdateText,
  splitTelegramText,
} from './telegram.js';
export { formatLinksNotation, parseLinksNotation } from './links-notation.js';
