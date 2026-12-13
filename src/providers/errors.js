/**
 * Provider errors.
 *
 * Every provider normalizes upstream failures into `ProviderError` so the HTTP
 * server can map them to an OpenAI error response with a sensible status code
 * and can decide whether another provider in a fallback chain may serve the
 * request. Messages never include API keys: values passed as `secrets` are
 * redacted before an error leaves the provider.
 */

const MAX_ERROR_BODY_CHARS = 1000;
const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

/**
 * Truncate a string to a readable length for an error message.
 *
 * @param {string} text - Text to truncate
 * @param {number} [limit] - Maximum characters to keep
 * @returns {string} Truncated text
 */
export function truncate(text, limit = MAX_ERROR_BODY_CHARS) {
  if (typeof text !== 'string') {
    return '';
  }
  return text.length > limit ? `${text.slice(0, limit)}...` : text;
}

/**
 * Replace every occurrence of a secret in a string with `[redacted]`.
 *
 * @param {string} text - Text that may contain credentials
 * @param {string[]} secrets - Credential values to redact
 * @returns {string} Text safe to log or return
 */
export function redactSecrets(text, secrets = []) {
  let redacted = typeof text === 'string' ? text : '';
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 4) {
      redacted = redacted.split(secret).join('[redacted]');
    }
  }
  return redacted;
}

/**
 * Whether an HTTP status should be retried.
 *
 * @param {number} status - Upstream HTTP status
 * @returns {boolean} True when the request may be retried
 */
export function isRetryableStatus(status) {
  return RETRYABLE_STATUSES.has(status);
}

/**
 * Error carrying provider context for the HTTP layer.
 */
export class ProviderError extends Error {
  /**
   * @param {string} message - Human-readable message, already redacted
   * @param {object} [options]
   * @param {number} [options.status] - Upstream HTTP status, if any
   * @param {string} [options.type] - OpenAI error type
   * @param {string} [options.code] - OpenAI error code
   * @param {boolean} [options.retryable] - Whether a fallback may retry
   * @param {number} [options.retryAfterMs] - Delay requested by the upstream
   * @param {string} [options.provider] - Provider name
   * @param {string} [options.body] - Truncated upstream body
   * @param {Error} [options.cause] - Original error
   */
  constructor(
    message,
    {
      status,
      type = 'api_error',
      code = 'upstream_error',
      retryable,
      retryAfterMs,
      provider,
      body,
      cause,
    } = {}
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'ProviderError';
    this.status = status;
    this.type = type;
    this.code = code;
    this.retryable =
      retryable ?? (status === undefined || isRetryableStatus(status));
    this.retryAfterMs = retryAfterMs;
    this.provider = provider;
    this.body = body;
  }
}

/**
 * Convert any thrown value into a ProviderError.
 *
 * @param {unknown} error - Thrown value
 * @param {object} [options]
 * @param {string} [options.provider] - Provider name
 * @param {string[]} [options.secrets] - Credential values to redact
 * @returns {ProviderError} Normalized provider error
 */
export function toProviderError(error, { provider, secrets = [] } = {}) {
  if (error instanceof ProviderError) {
    if (provider && !error.provider) {
      error.provider = provider;
    }
    return error;
  }
  const rawMessage =
    error && typeof error === 'object' && 'message' in error
      ? String(error.message)
      : String(error);
  const message = redactSecrets(rawMessage, secrets);
  const aborted =
    error &&
    typeof error === 'object' &&
    (error.name === 'AbortError' || error.name === 'TimeoutError');
  if (aborted) {
    return new ProviderError(`Upstream request aborted: ${message}`, {
      status: 504,
      code: 'timeout',
      retryable: true,
      provider,
      cause: error instanceof Error ? error : undefined,
    });
  }
  return new ProviderError(`Upstream request failed: ${message}`, {
    status: 502,
    code: 'upstream_error',
    retryable: true,
    provider,
    cause: error instanceof Error ? error : undefined,
  });
}
