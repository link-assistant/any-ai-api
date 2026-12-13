/**
 * OpenAI-compatible embeddings request validation and response shaping.
 */

import { ChatRequestError } from './chat-completion.js';

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validateInput(input) {
  if (typeof input === 'string') {
    if (input.trim() === '') {
      throw new ChatRequestError('input must not be empty');
    }
    return input;
  }
  if (!Array.isArray(input) || input.length === 0) {
    throw new ChatRequestError(
      'input must be a string or a non-empty array of strings or token arrays'
    );
  }
  const allStrings = input.every((entry) => typeof entry === 'string');
  if (allStrings) {
    return input;
  }
  const allTokenArrays = input.every(
    (entry) =>
      Array.isArray(entry) &&
      entry.length > 0 &&
      entry.every((token) => Number.isInteger(token))
  );
  if (allTokenArrays) {
    return input;
  }
  throw new ChatRequestError(
    'input must be a string or a non-empty array of strings or token arrays'
  );
}

/**
 * Validate an embeddings request body.
 *
 * @param {unknown} body - Parsed JSON request body
 * @returns {object} Normalized embeddings request
 */
export function validateEmbeddingsRequest(body) {
  if (!isPlainObject(body)) {
    throw new ChatRequestError('request body must be a JSON object');
  }
  if (typeof body.model !== 'string' || body.model.trim() === '') {
    throw new ChatRequestError('model must be a non-empty string');
  }
  if (body.input === undefined) {
    throw new ChatRequestError('input is required');
  }
  const request = {
    model: body.model,
    input: validateInput(body.input),
  };
  if (typeof body.encoding_format === 'string') {
    if (!['float', 'base64'].includes(body.encoding_format)) {
      throw new ChatRequestError('encoding_format must be float or base64');
    }
    request.encodingFormat = body.encoding_format;
  }
  if (body.dimensions !== undefined) {
    if (!Number.isInteger(body.dimensions) || body.dimensions <= 0) {
      throw new ChatRequestError('dimensions must be a positive integer');
    }
    request.dimensions = body.dimensions;
  }
  if (typeof body.user === 'string') {
    request.user = body.user;
  }
  return request;
}

/**
 * Build an OpenAI-compatible embeddings response.
 *
 * @param {object} options - Embedding data
 * @param {Array<object>} options.data - Embedding records
 * @param {string} options.model - Model identifier
 * @param {object} [options.usage] - Token usage
 * @returns {object} Response payload in the OpenAI embeddings shape
 */
export function buildEmbeddingsResponse({ data, model, usage }) {
  const response = {
    object: 'list',
    data: (Array.isArray(data) ? data : []).map((entry, index) => ({
      object: 'embedding',
      index: Number.isInteger(entry.index) ? entry.index : index,
      embedding: entry.embedding,
    })),
    model,
  };
  if (usage) {
    response.usage = {
      prompt_tokens: usage.prompt_tokens ?? 0,
      total_tokens: usage.total_tokens ?? usage.prompt_tokens ?? 0,
    };
  }
  return response;
}
