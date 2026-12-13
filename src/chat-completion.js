/**
 * OpenAI-compatible chat completion request validation and response shaping.
 *
 * The API accepts the OpenAI chat completions request shape and replies with
 * the OpenAI chat completion / error response shapes so existing OpenAI
 * clients can talk to any registered provider unchanged. Validation keeps the
 * fields providers need (tools, multimodal content, structured output,
 * sampling, streaming) and rejects malformed input early.
 */

import { buildAssistantMessage } from './providers/format.js';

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

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validateContentPart(part, path) {
  if (typeof part === 'string') {
    return part;
  }
  if (!isPlainObject(part)) {
    throw new ChatRequestError(`${path} must be an object or a string`);
  }
  if (typeof part.type !== 'string' || part.type === '') {
    throw new ChatRequestError(`${path}.type must be a non-empty string`);
  }
  if (part.type === 'text') {
    if (typeof part.text !== 'string') {
      throw new ChatRequestError(`${path}.text must be a string`);
    }
    return { type: 'text', text: part.text };
  }
  if (part.type === 'image_url') {
    const image = part.image_url;
    const url =
      typeof image === 'string'
        ? image
        : isPlainObject(image) && typeof image.url === 'string'
          ? image.url
          : undefined;
    if (!url) {
      throw new ChatRequestError(`${path}.image_url.url must be a string`);
    }
    return { type: 'image_url', image_url: { url } };
  }
  return { ...part };
}

function validateContent(content, path, { allowNull = false } = {}) {
  if (typeof content === 'string') {
    return content;
  }
  if (content === null && allowNull) {
    return null;
  }
  if (!Array.isArray(content)) {
    throw new ChatRequestError(
      `${path} must be a string${allowNull ? ', an array, or null' : ' or an array'}`
    );
  }
  return content.map((part, index) =>
    validateContentPart(part, `${path}[${index}]`)
  );
}

function validateToolCall(call, path) {
  if (!isPlainObject(call)) {
    throw new ChatRequestError(`${path} must be an object`);
  }
  const fn = call.function;
  if (!isPlainObject(fn) || typeof fn.name !== 'string' || fn.name === '') {
    throw new ChatRequestError(`${path}.function.name must be a string`);
  }
  const args =
    typeof fn.arguments === 'string'
      ? fn.arguments
      : fn.arguments === undefined
        ? '{}'
        : JSON.stringify(fn.arguments);
  return {
    id: typeof call.id === 'string' ? call.id : `call_${path}`,
    type: 'function',
    function: { name: fn.name, arguments: args },
  };
}

function validateMessage(message, index) {
  const path = `messages[${index}]`;
  if (!isPlainObject(message)) {
    throw new ChatRequestError(`${path} must be an object`);
  }
  if (typeof message.role !== 'string' || !ROLES.includes(message.role)) {
    throw new ChatRequestError(
      `${path}.role must be one of: ${ROLES.join(', ')}`
    );
  }
  const toolCalls = message.tool_calls;
  if (toolCalls !== undefined && !Array.isArray(toolCalls)) {
    throw new ChatRequestError(`${path}.tool_calls must be an array`);
  }
  const validatedCalls = Array.isArray(toolCalls)
    ? toolCalls.map((call, callIndex) =>
        validateToolCall(call, `${path}.tool_calls[${callIndex}]`)
      )
    : undefined;
  const content = validateContent(message.content, `${path}.content`, {
    allowNull: Boolean(validatedCalls),
  });
  if (content === null && !validatedCalls) {
    throw new ChatRequestError(`${path}.content is required`);
  }
  if (message.role === 'tool' && typeof message.tool_call_id !== 'string') {
    throw new ChatRequestError(`${path}.tool_call_id must be a string`);
  }
  const result = { role: message.role, content };
  if (typeof message.name === 'string') {
    result.name = message.name;
  }
  if (typeof message.tool_call_id === 'string') {
    result.tool_call_id = message.tool_call_id;
  }
  if (validatedCalls) {
    result.tool_calls = validatedCalls;
  }
  return result;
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

function validatePositiveInteger(value, field) {
  if (value === undefined) {
    return undefined;
  }
  if (!Number.isInteger(value) || value <= 0) {
    throw new ChatRequestError(`${field} must be a positive integer`);
  }
  return value;
}

function validateStop(stop) {
  if (stop === undefined) {
    return undefined;
  }
  if (typeof stop === 'string') {
    return stop;
  }
  if (Array.isArray(stop) && stop.every((entry) => typeof entry === 'string')) {
    return stop;
  }
  throw new ChatRequestError('stop must be a string or an array of strings');
}

function validateTools(tools) {
  if (tools === undefined) {
    return undefined;
  }
  if (!Array.isArray(tools)) {
    throw new ChatRequestError('tools must be an array');
  }
  return tools.map((tool, index) => {
    if (!isPlainObject(tool)) {
      throw new ChatRequestError(`tools[${index}] must be an object`);
    }
    if (tool.type !== undefined && tool.type !== 'function') {
      return { ...tool };
    }
    if (!isPlainObject(tool.function)) {
      throw new ChatRequestError(`tools[${index}].function must be an object`);
    }
    if (typeof tool.function.name !== 'string' || tool.function.name === '') {
      throw new ChatRequestError(`tools[${index}].function.name is required`);
    }
    return {
      type: 'function',
      function: {
        name: tool.function.name,
        ...(typeof tool.function.description === 'string'
          ? { description: tool.function.description }
          : {}),
        ...(tool.function.parameters !== undefined
          ? { parameters: tool.function.parameters }
          : {}),
        ...(tool.function.strict !== undefined
          ? { strict: tool.function.strict }
          : {}),
      },
    };
  });
}

function validateToolChoice(toolChoice) {
  if (toolChoice === undefined) {
    return undefined;
  }
  if (['auto', 'none', 'required'].includes(toolChoice)) {
    return toolChoice;
  }
  if (
    isPlainObject(toolChoice) &&
    toolChoice.type === 'function' &&
    isPlainObject(toolChoice.function) &&
    typeof toolChoice.function.name === 'string'
  ) {
    return {
      type: 'function',
      function: { name: toolChoice.function.name },
    };
  }
  throw new ChatRequestError(
    'tool_choice must be auto, none, required, or a function selector'
  );
}

function validateResponseFormat(responseFormat) {
  if (responseFormat === undefined) {
    return undefined;
  }
  if (
    !isPlainObject(responseFormat) ||
    typeof responseFormat.type !== 'string'
  ) {
    throw new ChatRequestError('response_format must be an object with a type');
  }
  return { ...responseFormat };
}

function validateStreamOptions(streamOptions) {
  if (streamOptions === undefined) {
    return false;
  }
  if (!isPlainObject(streamOptions)) {
    throw new ChatRequestError('stream_options must be an object');
  }
  return streamOptions.include_usage === true;
}

const FINITE_REQUEST_FIELDS = [
  ['temperature', 'temperature'],
  ['top_p', 'topP'],
  ['top_k', 'topK'],
  ['presence_penalty', 'presencePenalty'],
  ['frequency_penalty', 'frequencyPenalty'],
];

function assignDefined(target, values) {
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) {
      target[key] = value;
    }
  }
}

function validateSeed(seed) {
  if (seed === undefined) {
    return undefined;
  }
  if (!Number.isInteger(seed)) {
    throw new ChatRequestError('seed must be an integer');
  }
  return seed;
}

function stringOrUndefined(value) {
  return typeof value === 'string' ? value : undefined;
}

function booleanOrUndefined(value) {
  return typeof value === 'boolean' ? value : undefined;
}

function applyOptionalFields(body, request) {
  const numbers = {};
  for (const [source, target] of FINITE_REQUEST_FIELDS) {
    numbers[target] = validateFiniteNumber(body, source);
  }
  assignDefined(request, numbers);
  assignDefined(request, {
    n: validatePositiveInteger(body.n, 'n'),
    seed: validateSeed(body.seed),
    topLogprobs:
      body.top_logprobs === undefined
        ? undefined
        : validatePositiveInteger(body.top_logprobs, 'top_logprobs'),
    stop: validateStop(body.stop),
    tools: validateTools(body.tools),
    toolChoice: validateToolChoice(body.tool_choice),
    responseFormat: validateResponseFormat(body.response_format),
  });
  assignDefined(request, {
    user: stringOrUndefined(body.user),
    reasoningEffort: stringOrUndefined(body.reasoning_effort),
    parallelToolCalls: booleanOrUndefined(body.parallel_tool_calls),
    logprobs: booleanOrUndefined(body.logprobs),
  });
}

/**
 * Validate a raw chat completion request body and return the normalized
 * request handed to providers. Throws ChatRequestError for invalid input.
 *
 * @param {unknown} body - Parsed JSON request body
 * @returns {object} Normalized chat completion request
 */
export function validateChatRequest(body) {
  if (!isPlainObject(body)) {
    throw new ChatRequestError('request body must be a JSON object');
  }
  const { model, messages } = body;
  if (typeof model !== 'string' || model.trim() === '') {
    throw new ChatRequestError('model must be a non-empty string');
  }
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new ChatRequestError('messages must be a non-empty array');
  }
  const maxTokens = validatePositiveInteger(body.max_tokens, 'max_tokens');
  const maxCompletionTokens = validatePositiveInteger(
    body.max_completion_tokens,
    'max_completion_tokens'
  );
  const request = {
    model,
    messages: messages.map(validateMessage),
    maxTokens: maxCompletionTokens ?? maxTokens,
    stream: body.stream === true,
  };
  applyOptionalFields(body, request);
  if (request.stream && body.stream_options !== undefined) {
    request.streamIncludeUsage = validateStreamOptions(body.stream_options);
  }
  return request;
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
  toolCalls,
  reasoning,
}) {
  const message = buildAssistantMessage({
    content,
    toolCalls,
    reasoning,
  });
  const response = {
    id,
    object: 'chat.completion',
    created,
    model,
    choices: [
      {
        index: 0,
        message,
        logprobs: null,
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
