/**
 * Telegram bot front end: a dependency-free client for the Telegram Bot API
 * plus the long-polling and webhook loops that turn bot messages into
 * gateway completions.
 *
 * The Telegram Bot API is plain HTTPS JSON, so a small `fetch` wrapper covers
 * everything the bot needs and the core stays free of new dependencies.
 * `createGatewayBotComplete` wires the bot to a provider registry, so a
 * Telegram chat becomes a chat front for every configured provider.
 *
 * Privacy notice: messages sent to the bot travel through Telegram's servers
 * and then to whichever provider answers the completion. Keep secrets out of
 * bot chats, and prefer official API access whenever a key or free tier is
 * available.
 */

import { resolveModelCandidates } from './providers/registry.js';

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;
const DEFAULT_LONG_POLL_TIMEOUT_S = 30;
const DEFAULT_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30000;
const SECRET_TOKEN_HEADER = 'x-telegram-bot-api-secret-token';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Error for Telegram Bot API responses with `ok: false`. Carries the HTTP
 * status, the Telegram error code, and the optional retry-after seconds.
 */
export class TelegramApiError extends Error {
  constructor(message, { statusCode, errorCode, retryAfter } = {}) {
    super(message);
    this.name = 'TelegramApiError';
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.retryAfter = retryAfter;
  }
}

/**
 * Split text into chunks Telegram accepts as a single message. Telegram
 * rejects messages longer than 4096 characters, so long completions are
 * sent as consecutive messages.
 *
 * @param {string} text - Text to split
 * @param {number} [maxLength] - Maximum chunk length (default 4096)
 * @returns {string[]} Chunks, each within `maxLength`
 */
export function splitTelegramText(
  text,
  maxLength = TELEGRAM_MAX_MESSAGE_LENGTH
) {
  if (typeof text !== 'string') {
    throw new TypeError('text must be a string');
  }
  if (!Number.isInteger(maxLength) || maxLength <= 0) {
    throw new TypeError('maxLength must be a positive integer');
  }
  if (text.length <= maxLength) {
    return [text];
  }
  const chunks = [];
  for (let start = 0; start < text.length; start += maxLength) {
    chunks.push(text.slice(start, start + maxLength));
  }
  return chunks;
}

/**
 * Extract the text of an incoming update. Only plain messages carry text the
 * bot can answer; other update kinds resolve to null and are skipped.
 *
 * @param {object} update - Telegram update object
 * @returns {string|null} Message text, or null when the update carries none
 */
export function extractUpdateText(update) {
  const message = update && typeof update === 'object' ? update.message : null;
  const text =
    message && typeof message.text === 'string' ? message.text : null;
  return text === null || text.trim() === '' ? null : text;
}

function findHeader(headers, name) {
  if (!headers || typeof headers !== 'object') {
    return undefined;
  }
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      return value;
    }
  }
  return undefined;
}

/**
 * Create a small client for the Telegram Bot API over `fetch`. Every method
 * resolves to the `result` of a successful call and throws TelegramApiError
 * when Telegram reports `ok: false` or the transport fails.
 *
 * @param {object} options
 * @param {string} options.token - Bot token from @BotFather
 * @param {typeof fetch} [options.fetch] - fetch implementation (default globalThis.fetch)
 * @param {string} [options.baseUrl] - API base URL (default https://api.telegram.org)
 * @returns {object} Client with getUpdates, sendMessage, sendChatAction, setWebhook, and deleteWebhook
 */
export function createTelegramClient({
  token,
  fetch: fetchImpl,
  baseUrl = TELEGRAM_API_BASE,
} = {}) {
  if (typeof token !== 'string' || token === '') {
    throw new TypeError('token must be a non-empty string');
  }
  const fetchFn = fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new TypeError('fetch must be a function');
  }

  async function request(method, params = {}) {
    let response;
    try {
      response = await fetchFn(`${baseUrl}/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params),
      });
    } catch (error) {
      throw new TelegramApiError(
        `Telegram request ${method} failed: ${error.message}`,
        { cause: error }
      );
    }
    let payload;
    try {
      payload = await response.json();
    } catch (error) {
      throw new TelegramApiError(
        `Telegram response ${method} was not JSON: ${error.message}`,
        { statusCode: response.status, cause: error }
      );
    }
    if (!payload || payload.ok !== true) {
      const retryAfter =
        payload &&
        payload.parameters &&
        typeof payload.parameters.retry_after === 'number'
          ? payload.parameters.retry_after
          : undefined;
      throw new TelegramApiError(
        payload && typeof payload.description === 'string'
          ? payload.description
          : `Telegram request ${method} failed`,
        {
          statusCode: response.status,
          errorCode: payload ? payload.error_code : undefined,
          retryAfter,
        }
      );
    }
    return payload.result;
  }

  return {
    request,
    getUpdates: (options = {}) =>
      request('getUpdates', {
        ...(options.offset === undefined ? {} : { offset: options.offset }),
        ...(options.limit === undefined ? {} : { limit: options.limit }),
        ...(options.timeout === undefined ? {} : { timeout: options.timeout }),
        ...(options.allowedUpdates === undefined
          ? {}
          : { allowed_updates: options.allowedUpdates }),
      }),
    sendMessage: ({ chatId, text, replyToMessageId } = {}) =>
      request('sendMessage', {
        chat_id: chatId,
        text,
        ...(replyToMessageId === undefined
          ? {}
          : { reply_to_message_id: replyToMessageId }),
      }),
    sendChatAction: ({ chatId, action = 'typing' } = {}) =>
      request('sendChatAction', { chat_id: chatId, action }),
    setWebhook: (options = {}) =>
      request('setWebhook', {
        url: options.url,
        ...(options.secretToken === undefined
          ? {}
          : { secret_token: options.secretToken }),
        ...(options.allowedUpdates === undefined
          ? {}
          : { allowed_updates: options.allowedUpdates }),
      }),
    deleteWebhook: (options = {}) =>
      request('deleteWebhook', {
        ...(options.dropPendingUpdates ? { drop_pending_updates: true } : {}),
      }),
  };
}

function normalizeCompleteResult(result) {
  if (typeof result === 'string') {
    return result;
  }
  if (
    result &&
    typeof result === 'object' &&
    typeof result.content === 'string'
  ) {
    return result.content;
  }
  throw new TypeError('complete must resolve to a string or { content }');
}

/**
 * Create the Telegram bot: an injected `complete` function answers each
 * message, and the bot delivers replies over the Bot API. `processUpdate`
 * handles one update (used by both loops and by tests); `start` runs the
 * long-polling loop until `stop` is called.
 *
 * @param {object} options
 * @param {string} options.token - Bot token from @BotFather
 * @param {(text: string, update: object) => Promise<string | { content: string }>} options.complete - Function that answers a message
 * @param {object} [options.client] - Prebuilt client from createTelegramClient (fetch is injected for tests)
 * @param {number} [options.pollTimeout] - Long-poll timeout in seconds (default 30)
 * @param {string[]} [options.allowedUpdates] - Update kinds to receive (default ['message'])
 * @param {number} [options.backoffMs] - Initial retry delay after poll errors, doubled up to 30s (default 1000)
 * @param {(error: Error, update: object|null) => void} [options.onError] - Called when completion or delivery fails; the default sends the error back to the chat
 * @returns {object} Bot with start, stop, processUpdate, and client
 */
export function createTelegramBot({
  token,
  complete,
  client,
  pollTimeout = DEFAULT_LONG_POLL_TIMEOUT_S,
  allowedUpdates = ['message'],
  backoffMs = DEFAULT_BACKOFF_MS,
  onError,
} = {}) {
  if (typeof complete !== 'function') {
    throw new TypeError('complete must be a function');
  }
  const api = client ?? createTelegramClient({ token });

  let offset = 0;
  let running = false;
  let stopped = false;

  async function deliverError(update, error) {
    if (typeof onError === 'function') {
      onError(error, update);
      return;
    }
    const chatId =
      update && update.message && update.message.chat
        ? update.message.chat.id
        : undefined;
    if (chatId === undefined) {
      return;
    }
    try {
      await api.sendMessage({
        chatId,
        text: `The request failed: ${error.message}`,
      });
    } catch {
      // Delivery of the error notice itself failed; nothing else to do.
    }
  }

  async function processUpdate(update) {
    const text = extractUpdateText(update);
    if (text === null) {
      return null;
    }
    const chatId = update.message.chat.id;
    try {
      await api.sendChatAction({ chatId, action: 'typing' });
      const reply = normalizeCompleteResult(await complete(text, update));
      for (const chunk of splitTelegramText(reply)) {
        await api.sendMessage({
          chatId,
          text: chunk,
          replyToMessageId: update.message.message_id,
        });
      }
      return reply;
    } catch (error) {
      await deliverError(update, error);
      return null;
    }
  }

  async function start() {
    if (running) {
      throw new Error('Telegram bot is already running');
    }
    running = true;
    stopped = false;
    let backoff = backoffMs;
    try {
      while (!stopped) {
        try {
          const updates = await api.getUpdates({
            offset,
            timeout: pollTimeout,
            allowedUpdates,
          });
          backoff = backoffMs;
          for (const update of updates ?? []) {
            if (typeof update.update_id === 'number') {
              offset = update.update_id + 1;
            }
            await processUpdate(update);
            if (stopped) {
              break;
            }
          }
        } catch (error) {
          if (stopped) {
            break;
          }
          if (typeof onError === 'function') {
            onError(error, null);
          }
          await sleep(backoff);
          backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
        }
      }
    } finally {
      running = false;
    }
  }

  function stop() {
    stopped = true;
  }

  return { start, stop, processUpdate, client: api };
}

/**
 * Create a webhook handler for deployments where Telegram pushes updates to
 * an HTTPS endpoint. `handleUpdate` verifies the optional secret token and
 * processes one update; the host mounts it on any HTTP server.
 *
 * @param {object} options
 * @param {string} options.token - Bot token from @BotFather
 * @param {(text: string, update: object) => Promise<string | { content: string }>} options.complete - Function that answers a message
 * @param {string} [options.secretToken] - Expected X-Telegram-Bot-Api-Secret-Token header value
 * @param {object} [options.client] - Prebuilt client from createTelegramClient
 * @param {(error: Error, update: object|null) => void} [options.onError] - Error hook passed to the bot
 * @returns {object} Handler with handleUpdate, setWebhook, and deleteWebhook
 */
export function createTelegramWebhookHandler({
  token,
  complete,
  secretToken,
  client,
  onError,
} = {}) {
  const api = client ?? createTelegramClient({ token });
  const bot = createTelegramBot({ token, complete, client: api, onError });
  return {
    async handleUpdate(update, { headers } = {}) {
      if (
        typeof secretToken === 'string' &&
        secretToken !== '' &&
        findHeader(headers, SECRET_TOKEN_HEADER) !== secretToken
      ) {
        throw new TelegramApiError('Webhook secret token mismatch', {
          statusCode: 403,
        });
      }
      await bot.processUpdate(update);
      return { ok: true };
    },
    setWebhook: (options = {}) => api.setWebhook(options),
    deleteWebhook: (options = {}) => api.deleteWebhook(options),
  };
}

/**
 * Build the `complete` function that answers bot messages through a provider
 * registry: the model is resolved with the same routing the API server uses,
 * and fallback candidates are tried in order until one answers.
 *
 * @param {object} options
 * @param {object} options.registry - Registry created by createProviderRegistry
 * @param {string} options.model - Model identifier the bot serves
 * @param {string[]} [options.fallbacks] - Fallback model identifiers
 * @param {string} [options.systemPrompt] - System message prepended to every chat turn
 * @returns {(text: string) => Promise<string>} Completion function
 */
export function createGatewayBotComplete({
  registry,
  model,
  fallbacks,
  systemPrompt,
} = {}) {
  if (!registry || typeof registry.list !== 'function') {
    throw new TypeError('registry must be a provider registry');
  }
  if (typeof model !== 'string' || model === '') {
    throw new TypeError('model must be a non-empty string');
  }
  return async function gatewayComplete(text) {
    // The registry expects fallback chains as a model-keyed map; a plain
    // list of fallback models applies to the bot's model.
    const chains = Array.isArray(fallbacks)
      ? { [model]: fallbacks }
      : fallbacks;
    const candidates = await resolveModelCandidates(registry, model, {
      fallbacks: chains,
    });
    if (candidates.length === 0) {
      throw new Error(`Unknown model: ${model}`);
    }
    const messages = [
      ...(typeof systemPrompt === 'string' && systemPrompt !== ''
        ? [{ role: 'system', content: systemPrompt }]
        : []),
      { role: 'user', content: text },
    ];
    let lastError;
    for (const candidate of candidates) {
      try {
        const result = await candidate.provider.chatCompletion({
          model: candidate.model,
          messages,
        });
        return normalizeCompleteResult(result);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  };
}
