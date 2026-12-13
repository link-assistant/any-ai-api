/**
 * Small HTTP client shared by providers.
 *
 * Implements what production gateways need from an upstream call: a per-request
 * timeout, bounded exponential backoff for transient failures, `Retry-After`
 * support, truncated and redacted error bodies, and an injectable `fetch` so
 * every provider is testable without network access.
 */

import {
  ProviderError,
  isRetryableStatus,
  redactSecrets,
  truncate,
  toProviderError,
} from './errors.js';

const DEFAULT_TIMEOUT_MS = 60000;
const DEFAULT_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 500;
const MAX_RETRY_DELAY_MS = 8000;

const sleep = (ms) =>
  new Promise((resolve) => globalThis.setTimeout(resolve, ms));

function parseRetryAfter(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    return undefined;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const date = Date.parse(value);
  if (Number.isFinite(date)) {
    return Math.max(0, date - Date.now());
  }
  return undefined;
}

function headerValue(headers, name) {
  if (!headers) {
    return undefined;
  }
  if (typeof headers.get === 'function') {
    return headers.get(name) ?? undefined;
  }
  const key = Object.keys(headers).find(
    (candidate) => candidate.toLowerCase() === name.toLowerCase()
  );
  return key === undefined ? undefined : headers[key];
}

function buildErrorBody(text, secrets) {
  return truncate(redactSecrets(text, secrets));
}

function buildUpstreamError({ status, text, headers, secrets, provider }) {
  const body = buildErrorBody(text, secrets);
  const retryAfterMs = parseRetryAfter(headerValue(headers, 'retry-after'));
  return new ProviderError(
    `Upstream request failed (${status})${body ? `: ${body}` : ''}`,
    {
      status,
      code:
        status === 401 || status === 403
          ? 'invalid_api_key'
          : status === 429
            ? 'rate_limit_exceeded'
            : 'upstream_error',
      retryable: isRetryableStatus(status),
      retryAfterMs,
      provider,
      body,
    }
  );
}

function abortErrorFrom(signal) {
  if (!signal || !signal.aborted) {
    return undefined;
  }
  const reason = signal.reason;
  const error = new Error(
    reason instanceof Error ? reason.message : 'request aborted'
  );
  error.name = 'AbortError';
  return error;
}

/**
 * Create an HTTP client bound to one provider's settings.
 *
 * @param {object} [options]
 * @param {typeof fetch} [options.fetch] - fetch implementation
 * @param {number} [options.timeoutMs] - Per-attempt timeout (default 60000)
 * @param {number} [options.retries] - Retries after the first attempt (default 2)
 * @param {number} [options.retryDelayMs] - Base backoff delay (default 500)
 * @param {number} [options.maxRetryDelayMs] - Backoff cap (default 8000)
 * @param {string} [options.userAgent] - User-Agent header value
 * @param {string[]} [options.secrets] - Values redacted from errors
 * @param {string} [options.provider] - Provider name for error context
 * @returns {object} Client with `request`, `requestJson`, and `requestStream`
 */
export function createHttpClient({
  fetch: fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  retries = DEFAULT_RETRIES,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  maxRetryDelayMs = MAX_RETRY_DELAY_MS,
  userAgent = 'any-ai-api',
  secrets = [],
  provider,
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('fetch must be a function');
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError('timeoutMs must be a positive number');
  }
  if (!Number.isInteger(retries) || retries < 0) {
    throw new TypeError('retries must be a non-negative integer');
  }
  const retryLimit = retries;

  async function fetchOnce(url, init) {
    const externalSignal = init?.signal;
    if (externalSignal?.aborted) {
      throw abortErrorFrom(externalSignal);
    }
    const controller = new AbortController();
    let timedOut = false;
    const timer = globalThis.setTimeout(() => {
      timedOut = true;
      controller.abort(new Error(`timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    const onAbort = () => controller.abort(externalSignal.reason);
    externalSignal?.addEventListener?.('abort', onAbort, { once: true });
    try {
      return await fetchImpl(url, {
        ...init,
        signal: controller.signal,
        headers: {
          'user-agent': userAgent,
          ...init?.headers,
        },
      });
    } catch (error) {
      if (timedOut) {
        throw new ProviderError(
          `Upstream request timed out after ${timeoutMs}ms`,
          {
            status: 504,
            code: 'timeout',
            retryable: true,
            provider,
            cause: error instanceof Error ? error : undefined,
          }
        );
      }
      if (externalSignal?.aborted) {
        throw abortErrorFrom(externalSignal);
      }
      throw toProviderError(error, { provider, secrets });
    } finally {
      globalThis.clearTimeout(timer);
      externalSignal?.removeEventListener?.('abort', onAbort);
    }
  }

  async function request(url, init = {}) {
    let lastError;
    for (let attempt = 0; attempt <= retryLimit; attempt += 1) {
      try {
        const response = await fetchOnce(url, init);
        if (response.ok) {
          return response;
        }
        const text = await response.text();
        lastError = buildUpstreamError({
          status: response.status,
          text,
          headers: response.headers,
          secrets,
          provider,
        });
        if (!lastError.retryable || attempt === retryLimit) {
          throw lastError;
        }
      } catch (error) {
        const normalized = toProviderError(error, { provider, secrets });
        if (
          normalized.code === 'timeout' ||
          normalized.retryable === false ||
          error instanceof ProviderError
        ) {
          lastError = normalized;
        } else {
          lastError = normalized;
        }
        if (!lastError.retryable || attempt === retryLimit) {
          throw lastError;
        }
      }
      const requested = lastError?.retryAfterMs;
      const backoff = Math.min(maxRetryDelayMs, retryDelayMs * 2 ** attempt);
      await sleep(
        requested === undefined ? backoff : Math.min(requested, maxRetryDelayMs)
      );
    }
    throw lastError;
  }

  async function requestJson(url, init = {}) {
    const response = await request(url, init);
    const text = await response.text();
    if (text.trim() === '') {
      return { payload: undefined, response };
    }
    try {
      return { payload: JSON.parse(text), response };
    } catch (error) {
      throw new ProviderError(
        `Upstream returned invalid JSON: ${truncate(redactSecrets(text, secrets))}`,
        {
          status: 502,
          code: 'invalid_upstream_response',
          retryable: false,
          provider,
          cause: error,
        }
      );
    }
  }

  async function requestStream(url, init = {}) {
    return request(url, {
      ...init,
      headers: {
        accept: 'text/event-stream',
        ...init.headers,
      },
    });
  }

  return { request, requestJson, requestStream, timeoutMs, retries };
}
