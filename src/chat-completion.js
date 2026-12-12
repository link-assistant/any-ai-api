/**
 * OpenAI-compatible chat completion request validation and response shaping.
 *
 * The API accepts the OpenAI chat completions request shape and replies with
 * the OpenAI chat completion / error response shapes so existing OpenAI
 * clients can talk to any registered provider unchanged.
 */

export const ROLES = ['system', 'developer', 'user', 'assistant', 'tool'];

/**
 * Error for client requests that cannot be served. Carries the HTTP status
 * the API should report alongside the message.
 */
export class ChatRequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'ChatRequestError';
    this.status = status;
  }
}

function validateMessage(message, index) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    throw new ChatRequestError(`messages[${index}] must be an object`);
  }
  if (typeof message.role !== 'string' || !ROLES.includes(message.role)) {
    throw new ChatRequestError(
      `messages[${index}].role must be one of: ${ROLES.join(', ')}`
    );
  }
  if (typeof message.content !== 'string') {
    throw new ChatRequestError(`messages[${index}].content must be a string`);
  }
}

export function validateFiniteNumber(body, field) {
  if (body[field] === undefined) {
    return undefined;
  }
  if (typeof body[field] !== 'number' || !Number.isFinite(body[field])) {
    throw new ChatRequestError(`${field} must be a finite number`);
  }
  return body[field];
}

/**
 * Validate a raw chat completion request body and return the normalized
 * request handed to providers. Throws ChatRequestError for invalid input.
 *
 * @param {unknown} body - Parsed JSON request body
 * @returns {{ model: string, messages: Array<{ role: string, content: string }>, temperature: number|undefined, topP: number|undefined, maxTokens: number|undefined }}
 */
export function validateChatRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ChatRequestError('request body must be a JSON object');
  }
  const { model, messages } = body;
  if (typeof model !== 'string' || model.trim() === '') {
    throw new ChatRequestError('model must be a non-empty string');
  }
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new ChatRequestError('messages must be a non-empty array');
  }
  messages.forEach(validateMessage);
  const maxTokens = body.max_tokens;
  if (
    maxTokens !== undefined &&
    (!Number.isInteger(maxTokens) || maxTokens <= 0)
  ) {
    throw new ChatRequestError('max_tokens must be a positive integer');
  }
  return {
    model,
    messages: messages.map(({ role, content }) => ({ role, content })),
    temperature: validateFiniteNumber(body, 'temperature'),
    topP: validateFiniteNumber(body, 'top_p'),
    maxTokens,
  };
}

/**
 * Build an OpenAI-compatible chat completion response object.
 *
 * @param {object} options - Identifier, model, timestamp, and completion data
 * @returns {object} Response payload in the OpenAI chat.completion shape
 */
export function buildChatCompletionResponse({
  id,
  model,
  created,
  content,
  finishReason,
  usage,
}) {
  const response = {
    id,
    object: 'chat.completion',
    created,
    model,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content },
        finish_reason: finishReason ?? 'stop',
      },
    ],
  };
  if (usage) {
    response.usage = usage;
  }
  return response;
}

/**
 * Build an OpenAI-compatible error response object.
 *
 * @param {string} message - Human-readable error description
 * @param {object} [details] - Optional error type, param, and code
 * @returns {object} Payload in the OpenAI error shape
 */
export function buildErrorResponse(message, { type, param, code } = {}) {
  return {
    error: {
      message,
      type: type ?? 'invalid_request_error',
      param: param ?? null,
      code: code ?? null,
    },
  };
}

/**
 * Create a unique chat completion identifier.
 *
 * @returns {string} Identifier prefixed with `chatcmpl-`
 */
export function createCompletionId() {
  return `chatcmpl-${globalThis.crypto.randomUUID()}`;
}
