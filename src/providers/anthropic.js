/**
 * Anthropic Messages API provider.
 *
 * Anthropic's native protocol differs from OpenAI's in three important ways:
 * the system prompt is a top-level field, tool results are user content blocks
 * rather than tool-role messages, and images are typed blocks. This adapter
 * translates both directions so an OpenAI client can talk to Claude models
 * through the same `/v1/chat/completions` route as every other provider.
 */

import { appendQuery } from './openai-compatible.js';
import {
  contentToText,
  imageUrlFromPart,
  isImagePart,
  mapFinishReason,
  normalizeToolCalls,
  normalizeUsage,
  parseDataUrl,
  parseToolArguments,
} from './format.js';
import { createHttpClient } from './http.js';
import { ProviderError } from './errors.js';
import { parseSse, parseSseJson } from '../streaming.js';

const DEFAULT_BASE_URL = 'https://api.anthropic.com/v1';
const DEFAULT_API_VERSION = '2023-06-01';
const DEFAULT_MAX_TOKENS = 4096;
const EMPTY_SCHEMA = { type: 'object', properties: {} };

function imageBlock(part) {
  const url = imageUrlFromPart(part);
  if (!url) {
    return undefined;
  }
  const dataUrl = parseDataUrl(url);
  if (dataUrl) {
    return {
      type: 'image',
      source: {
        type: 'base64',
        media_type: dataUrl.mediaType,
        data: dataUrl.data,
      },
    };
  }
  return { type: 'image', source: { type: 'url', url } };
}

function contentParts(content) {
  if (typeof content === 'string') {
    return content === '' ? [] : [{ type: 'text', text: content }];
  }
  if (!Array.isArray(content)) {
    return [];
  }
  const parts = [];
  for (const part of content) {
    if (typeof part === 'string') {
      if (part !== '') {
        parts.push({ type: 'text', text: part });
      }
    } else if (part && typeof part === 'object') {
      if (typeof part.text === 'string') {
        if (part.text !== '') {
          parts.push({ type: 'text', text: part.text });
        }
      } else if (isImagePart(part)) {
        const block = imageBlock(part);
        if (block) {
          parts.push(block);
        }
      }
    }
  }
  return parts;
}

function toolUseBlocks(toolCalls) {
  return normalizeToolCalls(toolCalls).map((call) => ({
    type: 'tool_use',
    id: call.id,
    name: call.function.name,
    input: parseToolArguments(call.function.arguments),
  }));
}

function toolResultBlocks(message) {
  const parts = contentParts(message.content);
  return [
    {
      type: 'tool_result',
      tool_use_id: message.tool_call_id ?? '',
      content:
        parts.length === 1 && parts[0].type === 'text' ? parts[0].text : parts,
    },
  ];
}

function mergeMessage(messages, role, content) {
  const previous = messages[messages.length - 1];
  if (previous && previous.role === role) {
    const previousContent = Array.isArray(previous.content)
      ? previous.content
      : [{ type: 'text', text: previous.content }];
    previous.content = [...previousContent, ...content];
    return;
  }
  messages.push({ role, content });
}

function convertMessages(messages) {
  const system = [];
  const converted = [];
  for (const message of messages) {
    if (message.role === 'system' || message.role === 'developer') {
      const text = contentToText(message.content).trim();
      if (text !== '') {
        system.push(text);
      }
      continue;
    }
    if (message.role === 'tool') {
      mergeMessage(converted, 'user', toolResultBlocks(message));
      continue;
    }
    if (message.role === 'assistant') {
      const parts = contentParts(message.content);
      parts.push(...toolUseBlocks(message.tool_calls));
      if (parts.length > 0) {
        mergeMessage(converted, 'assistant', parts);
      }
      continue;
    }
    const parts = contentParts(message.content);
    if (parts.length > 0) {
      mergeMessage(converted, 'user', parts);
    }
  }
  return { system, messages: converted };
}

function convertTools(tools) {
  if (!Array.isArray(tools)) {
    return undefined;
  }
  const converted = [];
  for (const tool of tools) {
    const fn = tool?.function ?? tool;
    if (!fn || typeof fn.name !== 'string' || fn.name === '') {
      continue;
    }
    converted.push({
      name: fn.name,
      description: fn.description ?? '',
      input_schema: fn.parameters ?? EMPTY_SCHEMA,
    });
  }
  return converted.length > 0 ? converted : undefined;
}

function convertToolChoice(toolChoice, parallelToolCalls) {
  if (toolChoice === undefined) {
    return undefined;
  }
  const disableParallel =
    parallelToolCalls === false ? { disable_parallel_tool_use: true } : {};
  if (typeof toolChoice === 'string') {
    if (toolChoice === 'auto') {
      return { type: 'auto', ...disableParallel };
    }
    if (toolChoice === 'required') {
      return { type: 'any', ...disableParallel };
    }
    if (toolChoice === 'none') {
      return { type: 'none' };
    }
    return undefined;
  }
  if (
    toolChoice &&
    typeof toolChoice === 'object' &&
    toolChoice.type === 'function' &&
    typeof toolChoice.function?.name === 'string'
  ) {
    return {
      type: 'tool',
      name: toolChoice.function.name,
      ...disableParallel,
    };
  }
  return undefined;
}

function structuredOutputInstruction(responseFormat) {
  if (!responseFormat || typeof responseFormat !== 'object') {
    return '';
  }
  if (responseFormat.type === 'json_object') {
    return 'Respond with a single valid JSON object and no surrounding prose.';
  }
  if (responseFormat.type === 'json_schema' && responseFormat.json_schema) {
    return `Respond with JSON that matches this schema and no surrounding prose: ${JSON.stringify(responseFormat.json_schema.schema ?? responseFormat.json_schema)}`;
  }
  return '';
}

function buildBody(request, { maxTokens, apiVersion }) {
  const { system, messages } = convertMessages(request.messages);
  const systemParts = [...system];
  const instruction = structuredOutputInstruction(request.responseFormat);
  if (instruction !== '') {
    systemParts.push(instruction);
  }
  const body = {
    model: request.model,
    max_tokens: request.maxTokens ?? request.maxCompletionTokens ?? maxTokens,
    messages,
    ...(systemParts.length > 0 ? { system: systemParts.join('\n\n') } : {}),
    ...(request.temperature !== undefined
      ? { temperature: request.temperature }
      : {}),
    ...(request.topP !== undefined ? { top_p: request.topP } : {}),
    ...(request.topK !== undefined ? { top_k: request.topK } : {}),
    ...(request.stop !== undefined
      ? {
          stop_sequences: Array.isArray(request.stop)
            ? request.stop
            : [request.stop],
        }
      : {}),
    ...(request.user !== undefined
      ? { metadata: { user_id: request.user } }
      : {}),
  };
  const tools = convertTools(request.tools);
  if (tools) {
    body.tools = tools;
    const toolChoice = convertToolChoice(
      request.toolChoice,
      request.parallelToolCalls
    );
    if (toolChoice) {
      body.tool_choice = toolChoice;
    }
  }
  return { body, apiVersion };
}

function toChatResult(payload) {
  const blocks = Array.isArray(payload?.content) ? payload.content : [];
  const text = blocks
    .filter((block) => block?.type === 'text')
    .map((block) => block.text)
    .join('');
  const thinking = blocks
    .filter((block) => block?.type === 'thinking')
    .map((block) => block.thinking ?? '')
    .join('');
  const toolCalls = normalizeToolCalls(
    blocks
      .filter((block) => block?.type === 'tool_use')
      .map((block) => ({
        id: block.id,
        type: 'function',
        function: {
          name: block.name,
          arguments: JSON.stringify(block.input ?? {}),
        },
      }))
  );
  const result = {
    content: text,
    finishReason: mapFinishReason(payload?.stop_reason),
  };
  if (toolCalls.length > 0) {
    result.toolCalls = toolCalls;
    result.finishReason = 'tool_calls';
  }
  const usage = normalizeUsage(payload?.usage);
  if (usage) {
    result.usage = usage;
  }
  if (thinking !== '') {
    result.reasoning = thinking;
  }
  return result;
}

function* streamChunks(event) {
  const payload = parseSseJson(event.data);
  switch (event.event ?? payload?.type) {
    case 'message_start': {
      const usage = normalizeUsage(payload?.message?.usage);
      if (usage) {
        yield { usage: { ...usage, completion_tokens: 0 } };
      }
      return;
    }
    case 'content_block_start': {
      const block = payload?.content_block;
      if (block?.type === 'tool_use') {
        yield {
          toolCallDeltas: [
            {
              index: payload.index ?? 0,
              id: block.id,
              type: 'function',
              function: { name: block.name, arguments: '' },
            },
          ],
        };
      }
      return;
    }
    case 'content_block_delta': {
      const delta = payload?.delta;
      if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
        yield { contentDelta: delta.text };
      } else if (
        delta?.type === 'thinking_delta' &&
        typeof delta.thinking === 'string'
      ) {
        yield { reasoningDelta: delta.thinking };
      } else if (
        delta?.type === 'input_json_delta' &&
        typeof delta.partial_json === 'string'
      ) {
        yield {
          toolCallDeltas: [
            {
              index: payload.index ?? 0,
              type: 'function',
              function: { arguments: delta.partial_json },
            },
          ],
        };
      }
      return;
    }
    case 'message_delta': {
      const chunk = {};
      if (payload?.delta?.stop_reason) {
        chunk.finishReason = mapFinishReason(payload.delta.stop_reason);
      }
      const usage = normalizeUsage(payload?.usage);
      if (usage) {
        chunk.usage = { prompt_tokens: 0, ...usage };
      }
      yield chunk;
      return;
    }
    case 'error': {
      throw new ProviderError(
        `Anthropic stream error: ${payload?.error?.message ?? 'unknown error'}`,
        { status: 502, code: 'upstream_error', retryable: false }
      );
    }
    default:
      return;
  }
}

/**
 * Create a provider backed by Anthropic's Messages API.
 *
 * @param {object} options
 * @param {string} options.apiKey - Anthropic API key (sent as `x-api-key`)
 * @param {string} [options.name] - Provider name (default `anthropic`)
 * @param {string} [options.baseUrl] - API root (default `https://api.anthropic.com/v1`)
 * @param {string} [options.apiVersion] - `anthropic-version` header value
 * @param {string[]} [options.models] - Static model list; omitted means discovery
 * @param {number} [options.maxTokens] - Default `max_tokens` (default 4096)
 * @param {Record<string, string>} [options.headers] - Extra request headers
 * @param {typeof fetch} [options.fetch] - fetch implementation
 * @param {number} [options.timeoutMs] - Per-request timeout
 * @param {number} [options.retries] - Transient-failure retries
 * @returns {object} Provider implementing the chat, stream, and model APIs
 */
export function createAnthropicProvider({
  apiKey,
  name = 'anthropic',
  baseUrl = DEFAULT_BASE_URL,
  apiVersion = DEFAULT_API_VERSION,
  models,
  maxTokens = DEFAULT_MAX_TOKENS,
  headers = {},
  fetch: fetchImpl = globalThis.fetch,
  timeoutMs,
  retries,
  allowUnknownModels = true,
} = {}) {
  let root = baseUrl;
  while (root.endsWith('/')) {
    root = root.slice(0, -1);
  }
  const client = createHttpClient({
    fetch: fetchImpl,
    timeoutMs,
    retries,
    provider: name,
    secrets: [apiKey].filter(Boolean),
  });
  const requestHeaders = (stream = false) => ({
    'x-api-key': apiKey ?? '',
    'anthropic-version': apiVersion,
    'content-type': 'application/json',
    accept: stream ? 'text/event-stream' : 'application/json',
    ...headers,
  });

  const listModels = async () => {
    const collected = [];
    let afterId;
    for (let page = 0; page < 10; page += 1) {
      const url = appendQuery(`${root}/models`, {
        limit: '1000',
        ...(afterId ? { after_id: afterId } : {}),
      });
      const { payload } = await client.requestJson(url, {
        method: 'GET',
        headers: requestHeaders(),
      });
      const data = Array.isArray(payload?.data) ? payload.data : [];
      for (const model of data) {
        if (typeof model?.id === 'string' && model.id !== '') {
          collected.push(model.id);
        }
      }
      if (!payload?.has_more || typeof payload?.last_id !== 'string') {
        break;
      }
      afterId = payload.last_id;
    }
    return collected;
  };

  const chatCompletion = async (request) => {
    const { body } = buildBody(request, { maxTokens, apiVersion });
    const { payload } = await client.requestJson(`${root}/messages`, {
      method: 'POST',
      headers: requestHeaders(),
      body: JSON.stringify(body),
      signal: request.signal,
    });
    return toChatResult(payload);
  };

  const chatCompletionStream = async function* chatCompletionStream(request) {
    const { body } = buildBody(request, { maxTokens, apiVersion });
    const response = await client.requestStream(`${root}/messages`, {
      method: 'POST',
      headers: requestHeaders(true),
      body: JSON.stringify({ ...body, stream: true }),
      signal: request.signal,
    });
    let promptTokens = 0;
    let completionTokens = 0;
    for await (const event of parseSse(response)) {
      for (const chunk of streamChunks(event)) {
        if (chunk.usage) {
          if (chunk.usage.prompt_tokens > 0) {
            promptTokens = chunk.usage.prompt_tokens;
          }
          if (chunk.usage.completion_tokens > 0) {
            completionTokens = chunk.usage.completion_tokens;
          }
          const merged = {
            ...chunk,
            usage:
              chunk.finishReason === undefined
                ? {
                    prompt_tokens: promptTokens,
                    completion_tokens: completionTokens,
                    total_tokens: promptTokens + completionTokens,
                  }
                : {
                    prompt_tokens: promptTokens,
                    completion_tokens: completionTokens,
                    total_tokens: promptTokens + completionTokens,
                  },
          };
          yield merged;
        } else {
          yield chunk;
        }
      }
    }
  };

  const provider = {
    name,
    chatCompletion,
    chatCompletionStream,
    allowUnknownModels,
  };
  if (Array.isArray(models) && models.length > 0) {
    provider.models = models;
  } else {
    provider.listModels = listModels;
  }
  return provider;
}
