/**
 * OpenAI-compatible Responses API request validation and response shaping.
 *
 * The Responses API accepts the OpenAI `input` request shape (a plain string or
 * a list of input items) and replies with the OpenAI response object shape.
 * Requests are normalized into the internal chat-message form so every
 * registered provider can serve them through its existing chatCompletion
 * implementation without a separate code path.
 */

import {
  ChatRequestError,
  ROLES,
  validateFiniteNumber,
} from './chat-completion.js';

function extractContentText(content) {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') {
          return part;
        }
        if (part && typeof part === 'object' && typeof part.text === 'string') {
          return part.text;
        }
        throw new ChatRequestError(
          'content parts must be strings or objects with a text field'
        );
      })
      .join('');
  }
  throw new ChatRequestError('content must be a string or an array of parts');
}

function parseInputItem(item, index) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw new ChatRequestError(`input[${index}] must be an object`);
  }
  const role = item.role === undefined ? 'user' : item.role;
  if (!ROLES.includes(role)) {
    throw new ChatRequestError(
      `input[${index}].role must be one of: ${ROLES.join(', ')}`
    );
  }
  if (item.content === undefined) {
    throw new ChatRequestError(`input[${index}].content is required`);
  }
  return { role, content: extractContentText(item.content) };
}

function pushInstructions(messages, instructions) {
  if (instructions === undefined) {
    return;
  }
  if (typeof instructions !== 'string') {
    throw new ChatRequestError('instructions must be a string');
  }
  if (instructions.trim() !== '') {
    messages.push({ role: 'system', content: instructions });
  }
}

/**
 * Validate a raw Responses API request body and return the normalized request
 * handed to providers. Throws ChatRequestError for invalid input.
 *
 * @param {unknown} body - Parsed JSON request body
 * @returns {{ model: string, messages: Array<{ role: string, content: string }>, temperature: number|undefined, topP: number|undefined, maxTokens: number|undefined }}
 */
export function validateResponsesRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ChatRequestError('request body must be a JSON object');
  }
  const { model, input } = body;
  if (typeof model !== 'string' || model.trim() === '') {
    throw new ChatRequestError('model must be a non-empty string');
  }

  const messages = [];
  pushInstructions(messages, body.instructions);

  if (typeof input === 'string') {
    if (input.trim() === '') {
      throw new ChatRequestError('input must not be empty');
    }
    messages.push({ role: 'user', content: input });
  } else if (Array.isArray(input)) {
    if (input.length === 0) {
      throw new ChatRequestError('input must not be empty');
    }
    input.forEach((item, index) => messages.push(parseInputItem(item, index)));
  } else {
    throw new ChatRequestError('input must be a string or an array of items');
  }

  const maxTokens = body.max_output_tokens;
  if (
    maxTokens !== undefined &&
    (!Number.isInteger(maxTokens) || maxTokens <= 0)
  ) {
    throw new ChatRequestError('max_output_tokens must be a positive integer');
  }

  return {
    model,
    messages,
    temperature: validateFiniteNumber(body, 'temperature'),
    topP: validateFiniteNumber(body, 'top_p'),
    maxTokens,
  };
}

/**
 * Build an OpenAI-compatible Responses API response object.
 *
 * @param {object} options - Identifier, model, timestamp, and completion data
 * @returns {object} Response payload in the OpenAI response shape
 */
export function buildResponsesResponse({
  id,
  model,
  created,
  content,
  finishReason,
  usage,
}) {
  const response = {
    id,
    object: 'response',
    created_at: created,
    status: 'completed',
    model,
    output: [
      {
        id: `msg_${globalThis.crypto.randomUUID()}`,
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: content, annotations: [] }],
      },
    ],
  };
  if (finishReason === 'length') {
    response.status = 'incomplete';
    response.incomplete_details = { reason: 'max_output_tokens' };
  }
  if (usage) {
    response.usage = {
      input_tokens: usage.prompt_tokens ?? 0,
      output_tokens: usage.completion_tokens ?? 0,
      total_tokens: usage.total_tokens ?? 0,
    };
  }
  return response;
}

/**
 * Create a unique Responses API identifier.
 *
 * @returns {string} Identifier prefixed with `resp_`
 */
export function createResponseId() {
  return `resp_${globalThis.crypto.randomUUID()}`;
}
