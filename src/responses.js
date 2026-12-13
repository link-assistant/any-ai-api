/**
 * OpenAI-compatible Responses API request validation and response shaping.
 *
 * The Responses API accepts the OpenAI `input` request shape (a plain string,
 * a list of input items, or function-call items) and replies with the OpenAI
 * response object shape. Requests are normalized into the internal chat-message
 * form so every registered provider can serve them through its existing
 * chatCompletion implementation without a separate code path.
 */

import {
  ChatRequestError,
  ROLES,
  validateFiniteNumber,
} from './chat-completion.js';
import { contentToText } from './providers/format.js';

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizePart(part, path) {
  if (typeof part === 'string') {
    return { type: 'text', text: part };
  }
  if (!isPlainObject(part)) {
    throw new ChatRequestError(`${path} must be an object or a string`);
  }
  if (typeof part.text === 'string') {
    return { type: 'text', text: part.text };
  }
  if (typeof part.image_url === 'string') {
    return { type: 'image_url', image_url: { url: part.image_url } };
  }
  if (isPlainObject(part.image_url) && typeof part.image_url.url === 'string') {
    return { type: 'image_url', image_url: { url: part.image_url.url } };
  }
  throw new ChatRequestError(`${path} is not a supported content part`);
}

function normalizeContent(content, path) {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    throw new ChatRequestError(`${path} must be a string or an array of parts`);
  }
  const parts = content.map((part, index) =>
    normalizePart(part, `${path}[${index}]`)
  );
  if (parts.every((part) => part.type === 'text')) {
    return parts.map((part) => part.text).join('');
  }
  return parts;
}

function messageFromItem(item, index) {
  const path = `input[${index}]`;
  const role = item.role === undefined ? 'user' : item.role;
  if (!ROLES.includes(role)) {
    throw new ChatRequestError(
      `${path}.role must be one of: ${ROLES.join(', ')}`
    );
  }
  if (item.content === undefined) {
    throw new ChatRequestError(`${path}.content is required`);
  }
  return {
    role,
    content: normalizeContent(item.content, `${path}.content`),
  };
}

function functionCallFromItem(item, index) {
  const path = `input[${index}]`;
  if (typeof item.name !== 'string' || item.name === '') {
    throw new ChatRequestError(`${path}.name must be a non-empty string`);
  }
  const callId =
    typeof item.call_id === 'string' && item.call_id !== ''
      ? item.call_id
      : typeof item.id === 'string' && item.id !== ''
        ? item.id
        : undefined;
  if (!callId) {
    throw new ChatRequestError(`${path}.call_id must be a non-empty string`);
  }
  const args =
    typeof item.arguments === 'string'
      ? item.arguments
      : JSON.stringify(item.arguments ?? {});
  return {
    id: callId,
    type: 'function',
    function: { name: item.name, arguments: args },
  };
}

function appendFunctionCall(messages, item, index) {
  const call = functionCallFromItem(item, index);
  const previous = messages[messages.length - 1];
  if (previous?.role === 'assistant' && previous.tool_calls) {
    previous.tool_calls.push(call);
    return;
  }
  messages.push({
    role: 'assistant',
    content: null,
    tool_calls: [call],
  });
}

function appendFunctionOutput(messages, item, index) {
  const path = `input[${index}]`;
  if (typeof item.call_id !== 'string' || item.call_id === '') {
    throw new ChatRequestError(`${path}.call_id must be a non-empty string`);
  }
  messages.push({
    role: 'tool',
    tool_call_id: item.call_id,
    content: normalizeContent(item.output ?? '', `${path}.output`),
  });
}

function parseInputItem(item, index, messages) {
  if (!isPlainObject(item)) {
    throw new ChatRequestError(`input[${index}] must be an object`);
  }
  if (item.type === 'function_call') {
    appendFunctionCall(messages, item, index);
    return;
  }
  if (item.type === 'function_call_output') {
    appendFunctionOutput(messages, item, index);
    return;
  }
  messages.push(messageFromItem(item, index));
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

function convertTools(tools) {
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
    if (isPlainObject(tool.function)) {
      return { ...tool };
    }
    if (typeof tool.name !== 'string' || tool.name === '') {
      throw new ChatRequestError(`tools[${index}].name is required`);
    }
    return {
      type: 'function',
      function: {
        name: tool.name,
        ...(typeof tool.description === 'string'
          ? { description: tool.description }
          : {}),
        ...(tool.parameters !== undefined
          ? { parameters: tool.parameters }
          : {}),
        ...(tool.strict !== undefined ? { strict: tool.strict } : {}),
      },
    };
  });
}

function convertToolChoice(toolChoice) {
  if (toolChoice === undefined) {
    return undefined;
  }
  if (['auto', 'none', 'required'].includes(toolChoice)) {
    return toolChoice;
  }
  if (isPlainObject(toolChoice)) {
    if (toolChoice.type === 'function' && typeof toolChoice.name === 'string') {
      return {
        type: 'function',
        function: { name: toolChoice.name },
      };
    }
    if (
      toolChoice.type === 'function' &&
      isPlainObject(toolChoice.function) &&
      typeof toolChoice.function.name === 'string'
    ) {
      return {
        type: 'function',
        function: { name: toolChoice.function.name },
      };
    }
  }
  throw new ChatRequestError(
    'tool_choice must be auto, none, required, or a function selector'
  );
}

function convertTextFormat(text) {
  if (!isPlainObject(text) || !isPlainObject(text.format)) {
    return undefined;
  }
  const format = text.format;
  if (format.type === 'json_object') {
    return { type: 'json_object' };
  }
  if (format.type === 'json_schema' && format.schema !== undefined) {
    return {
      type: 'json_schema',
      json_schema: {
        name: format.name ?? 'response',
        schema: format.schema,
        ...(format.strict !== undefined ? { strict: format.strict } : {}),
      },
    };
  }
  return undefined;
}

function assignDefined(target, values) {
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) {
      target[key] = value;
    }
  }
}

function buildMessages(body) {
  const messages = [];
  pushInstructions(messages, body.instructions);
  const { input } = body;
  if (typeof input === 'string') {
    if (input.trim() === '') {
      throw new ChatRequestError('input must not be empty');
    }
    messages.push({ role: 'user', content: input });
    return messages;
  }
  if (!Array.isArray(input)) {
    throw new ChatRequestError('input must be a string or an array of items');
  }
  if (input.length === 0) {
    throw new ChatRequestError('input must not be empty');
  }
  input.forEach((item, index) => parseInputItem(item, index, messages));
  return messages;
}

function positiveIntegerOrUndefined(value, field) {
  if (value === undefined) {
    return undefined;
  }
  if (!Number.isInteger(value) || value <= 0) {
    throw new ChatRequestError(`${field} must be a positive integer`);
  }
  return value;
}

function applyResponsesOptions(body, request) {
  assignDefined(request, {
    temperature: validateFiniteNumber(body, 'temperature'),
    topP: validateFiniteNumber(body, 'top_p'),
    tools: convertTools(body.tools),
    toolChoice: convertToolChoice(body.tool_choice),
    parallelToolCalls:
      typeof body.parallel_tool_calls === 'boolean'
        ? body.parallel_tool_calls
        : undefined,
    responseFormat: convertTextFormat(body.text) ?? body.response_format,
    user: typeof body.user === 'string' ? body.user : undefined,
    reasoningEffort:
      typeof body.reasoning?.effort === 'string'
        ? body.reasoning.effort
        : undefined,
  });
}

/**
 * Validate a raw Responses API request body and return the normalized request
 * handed to providers. Throws ChatRequestError for invalid input.
 *
 * @param {unknown} body - Parsed JSON request body
 * @returns {object} Normalized request
 */
export function validateResponsesRequest(body) {
  if (!isPlainObject(body)) {
    throw new ChatRequestError('request body must be a JSON object');
  }
  const { model } = body;
  if (typeof model !== 'string' || model.trim() === '') {
    throw new ChatRequestError('model must be a non-empty string');
  }
  const messages = buildMessages(body);
  if (messages.length === 0) {
    throw new ChatRequestError('input must contain at least one message');
  }
  const request = {
    model,
    messages,
    maxTokens: positiveIntegerOrUndefined(
      body.max_output_tokens,
      'max_output_tokens'
    ),
    stream: body.stream === true,
  };
  applyResponsesOptions(body, request);
  return request;
}

function buildUsage(usage) {
  if (!usage) {
    return undefined;
  }
  const input = usage.prompt_tokens ?? 0;
  const output = usage.completion_tokens ?? 0;
  return {
    input_tokens: input,
    output_tokens: output,
    total_tokens: usage.total_tokens ?? input + output,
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
  toolCalls,
}) {
  const output = [];
  const hasToolCalls = Array.isArray(toolCalls) && toolCalls.length > 0;
  if (content !== '' || !hasToolCalls) {
    output.push({
      id: `msg_${globalThis.crypto.randomUUID()}`,
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [
        {
          type: 'output_text',
          text: content ?? '',
          annotations: [],
        },
      ],
    });
  }
  if (hasToolCalls) {
    for (const call of toolCalls) {
      output.push({
        id: `fc_${globalThis.crypto.randomUUID()}`,
        type: 'function_call',
        status: 'completed',
        call_id: call.id,
        name: call.function.name,
        arguments: call.function.arguments,
      });
    }
  }
  const response = {
    id,
    object: 'response',
    created_at: created,
    status: finishReason === 'length' ? 'incomplete' : 'completed',
    model,
    output,
    parallel_tool_calls: true,
    tool_choice: 'auto',
    tools: [],
  };
  if (finishReason === 'length') {
    response.incomplete_details = { reason: 'max_output_tokens' };
  }
  const responseUsage = buildUsage(usage);
  if (responseUsage) {
    response.usage = responseUsage;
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

/**
 * Extract the text from a Responses output payload.
 *
 * @param {object} response - Built Responses response
 * @returns {string} Concatenated output text
 */
export function outputText(response) {
  return (response.output ?? [])
    .filter((item) => item.type === 'message')
    .flatMap((item) => item.content ?? [])
    .map((part) => contentToText([part]))
    .join('');
}
