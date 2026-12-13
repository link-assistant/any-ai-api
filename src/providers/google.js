/**
 * Google Gemini provider.
 *
 * Gemini's `generateContent` protocol uses `contents` with user/model roles,
 * `systemInstruction` for the system prompt, and `functionCall` /
 * `functionResponse` parts for tools. This adapter translates OpenAI chat
 * requests into that shape, including images and structured output, and
 * translates the responses and SSE streams back.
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

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_MAX_TOKENS = 8192;

function modelPath(model) {
  const bare = model.startsWith('models/') ? model.slice(7) : model;
  return `models/${encodeURIComponent(bare)}`;
}

function inlineImage(part) {
  const url = imageUrlFromPart(part);
  if (!url) {
    return undefined;
  }
  const dataUrl = parseDataUrl(url);
  if (dataUrl) {
    return {
      inlineData: { mimeType: dataUrl.mediaType, data: dataUrl.data },
    };
  }
  return { fileData: { fileUri: url } };
}

function toParts(content) {
  if (typeof content === 'string') {
    return content === '' ? [] : [{ text: content }];
  }
  if (!Array.isArray(content)) {
    return [];
  }
  const parts = [];
  for (const part of content) {
    if (typeof part === 'string') {
      if (part !== '') {
        parts.push({ text: part });
      }
    } else if (part && typeof part === 'object') {
      if (typeof part.text === 'string') {
        if (part.text !== '') {
          parts.push({ text: part.text });
        }
      } else if (isImagePart(part)) {
        const image = inlineImage(part);
        if (image) {
          parts.push(image);
        }
      }
    }
  }
  return parts;
}

function functionCallParts(toolCalls) {
  return normalizeToolCalls(toolCalls).map((call) => ({
    functionCall: {
      name: call.function.name,
      args: parseToolArguments(call.function.arguments),
    },
  }));
}

function parseFunctionResponse(content) {
  const text = contentToText(content);
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed;
    }
    return { result: parsed };
  } catch {
    return { result: text };
  }
}

function collectToolNames(messages) {
  const names = new Map();
  for (const message of messages) {
    if (message.role !== 'assistant' || !Array.isArray(message.tool_calls)) {
      continue;
    }
    for (const call of message.tool_calls) {
      if (call?.id && call?.function?.name) {
        names.set(call.id, call.function.name);
      }
    }
  }
  return names;
}

function pushContent(contents, role, parts) {
  if (parts.length === 0) {
    return;
  }
  const previous = contents[contents.length - 1];
  if (previous && previous.role === role) {
    previous.parts.push(...parts);
    return;
  }
  contents.push({ role, parts });
}

function convertMessages(messages) {
  const system = [];
  const contents = [];
  const toolNames = collectToolNames(messages);
  for (const message of messages) {
    if (message.role === 'system' || message.role === 'developer') {
      const text = contentToText(message.content).trim();
      if (text !== '') {
        system.push(text);
      }
      continue;
    }
    if (message.role === 'tool') {
      const name = toolNames.get(message.tool_call_id) ?? 'tool';
      pushContent(contents, 'user', [
        {
          functionResponse: {
            name,
            response: parseFunctionResponse(message.content),
            ...(message.tool_call_id ? { id: message.tool_call_id } : {}),
          },
        },
      ]);
      continue;
    }
    if (message.role === 'assistant') {
      const parts = toParts(message.content);
      parts.push(...functionCallParts(message.tool_calls));
      pushContent(contents, 'model', parts);
      continue;
    }
    pushContent(contents, 'user', toParts(message.content));
  }
  return {
    systemInstruction:
      system.length > 0
        ? { parts: [{ text: system.join('\n\n') }] }
        : undefined,
    contents,
  };
}

function sanitizeSchema(schema, depth = 0) {
  if (depth > 20 || !schema || typeof schema !== 'object') {
    return schema;
  }
  if (Array.isArray(schema)) {
    return schema.map((item) => sanitizeSchema(item, depth + 1));
  }
  const result = {};
  for (const [key, value] of Object.entries(schema)) {
    if (
      key === '$schema' ||
      key === 'additionalProperties' ||
      key === 'strict'
    ) {
      continue;
    }
    if (key === 'properties' && value && typeof value === 'object') {
      result.properties = {};
      for (const [name, child] of Object.entries(value)) {
        result.properties[name] = sanitizeSchema(child, depth + 1);
      }
    } else if (
      key === 'items' ||
      key === 'anyOf' ||
      key === 'oneOf' ||
      key === 'allOf'
    ) {
      result[key] = sanitizeSchema(value, depth + 1);
    } else {
      result[key] = value;
    }
  }
  return result;
}

function convertTools(tools) {
  if (!Array.isArray(tools)) {
    return undefined;
  }
  const declarations = [];
  for (const tool of tools) {
    const fn = tool?.function ?? tool;
    if (!fn || typeof fn.name !== 'string' || fn.name === '') {
      continue;
    }
    declarations.push({
      name: fn.name,
      description: fn.description ?? '',
      parameters: sanitizeSchema(
        fn.parameters ?? { type: 'object', properties: {} }
      ),
    });
  }
  if (declarations.length === 0) {
    return undefined;
  }
  return [{ functionDeclarations: declarations }];
}

function convertToolConfig(toolChoice) {
  if (toolChoice === undefined) {
    return undefined;
  }
  if (toolChoice === 'none') {
    return { functionCallingConfig: { mode: 'NONE' } };
  }
  if (toolChoice === 'required') {
    return { functionCallingConfig: { mode: 'ANY' } };
  }
  if (
    toolChoice &&
    typeof toolChoice === 'object' &&
    toolChoice.type === 'function' &&
    typeof toolChoice.function?.name === 'string'
  ) {
    return {
      functionCallingConfig: {
        mode: 'ANY',
        allowedFunctionNames: [toolChoice.function.name],
      },
    };
  }
  return undefined;
}

function buildGenerationConfig(request) {
  const config = {};
  if (request.temperature !== undefined) {
    config.temperature = request.temperature;
  }
  if (request.topP !== undefined) {
    config.topP = request.topP;
  }
  if (request.topK !== undefined) {
    config.topK = request.topK;
  }
  if (request.maxTokens !== undefined) {
    config.maxOutputTokens = request.maxTokens;
  } else {
    config.maxOutputTokens = DEFAULT_MAX_TOKENS;
  }
  if (request.stop !== undefined) {
    config.stopSequences = Array.isArray(request.stop)
      ? request.stop
      : [request.stop];
  }
  if (request.n !== undefined) {
    config.candidateCount = request.n;
  }
  if (request.seed !== undefined) {
    config.seed = request.seed;
  }
  if (request.presencePenalty !== undefined) {
    config.presencePenalty = request.presencePenalty;
  }
  if (request.frequencyPenalty !== undefined) {
    config.frequencyPenalty = request.frequencyPenalty;
  }
  if (request.responseFormat?.type === 'json_object') {
    config.responseMimeType = 'application/json';
  } else if (request.responseFormat?.type === 'json_schema') {
    config.responseMimeType = 'application/json';
    const schema =
      request.responseFormat.json_schema?.schema ??
      request.responseFormat.json_schema;
    if (schema && typeof schema === 'object') {
      config.responseSchema = sanitizeSchema(schema);
    }
  }
  return config;
}

function buildBody(request) {
  const { systemInstruction, contents } = convertMessages(request.messages);
  const generationConfig = buildGenerationConfig(request);
  const tools = convertTools(request.tools);
  const toolConfig = convertToolConfig(request.toolChoice);
  return {
    contents,
    ...(systemInstruction ? { systemInstruction } : {}),
    ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
    ...(tools ? { tools } : {}),
    ...(toolConfig ? { toolConfig } : {}),
  };
}

function responseParts(payload) {
  const candidate = Array.isArray(payload?.candidates)
    ? payload.candidates[0]
    : undefined;
  return {
    candidate,
    parts: Array.isArray(candidate?.content?.parts)
      ? candidate.content.parts
      : [],
  };
}

function toChatResult(payload) {
  const { candidate, parts } = responseParts(payload);
  const text = parts
    .filter((part) => typeof part?.text === 'string' && !part.thought)
    .map((part) => part.text)
    .join('');
  const reasoning = parts
    .filter((part) => typeof part?.text === 'string' && part.thought)
    .map((part) => part.text)
    .join('');
  const toolCalls = normalizeToolCalls(
    parts
      .filter((part) => part?.functionCall)
      .map((part) => ({
        id: part.functionCall.id,
        type: 'function',
        function: {
          name: part.functionCall.name,
          arguments: JSON.stringify(part.functionCall.args ?? {}),
        },
      }))
  );
  const result = {
    content: text,
    finishReason:
      parts.some((part) => part?.functionCall) ||
      candidate?.finishReason === 'STOP'
        ? toolCalls.length > 0
          ? 'tool_calls'
          : mapFinishReason(candidate?.finishReason)
        : mapFinishReason(candidate?.finishReason),
  };
  if (toolCalls.length > 0) {
    result.toolCalls = toolCalls;
  }
  const usage = normalizeUsage(payload?.usageMetadata);
  if (usage) {
    result.usage = usage;
  }
  if (reasoning !== '') {
    result.reasoning = reasoning;
  }
  return result;
}

function* streamChunks(payload) {
  const { candidate, parts } = responseParts(payload);
  for (const part of parts) {
    if (typeof part?.text === 'string' && part.text !== '') {
      if (part.thought) {
        yield { reasoningDelta: part.text };
      } else {
        yield { contentDelta: part.text };
      }
    } else if (part?.functionCall) {
      yield {
        toolCallDeltas: [
          {
            index: 0,
            type: 'function',
            id: part.functionCall.id,
            function: {
              name: part.functionCall.name,
              arguments: JSON.stringify(part.functionCall.args ?? {}),
            },
          },
        ],
      };
    }
  }
  const chunk = {};
  if (candidate?.finishReason) {
    chunk.finishReason = mapFinishReason(candidate.finishReason);
  }
  const usage = normalizeUsage(payload?.usageMetadata);
  if (usage) {
    chunk.usage = usage;
  }
  if (Object.keys(chunk).length > 0) {
    yield chunk;
  }
}

/**
 * Create a provider backed by the Gemini `generateContent` API.
 *
 * @param {object} options
 * @param {string} options.apiKey - Google AI Studio API key
 * @param {string} [options.name] - Provider name (default `google`)
 * @param {string} [options.baseUrl] - API root
 * @param {string[]} [options.models] - Static model list; omitted means discovery
 * @param {Record<string, string>} [options.headers] - Extra request headers
 * @param {typeof fetch} [options.fetch] - fetch implementation
 * @param {number} [options.timeoutMs] - Per-request timeout
 * @param {number} [options.retries] - Transient-failure retries
 * @returns {object} Provider implementing chat, stream, models, and embeddings
 */
export function createGoogleProvider({
  apiKey,
  name = 'google',
  baseUrl = DEFAULT_BASE_URL,
  models,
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
    ...(apiKey ? { 'x-goog-api-key': apiKey } : {}),
    'content-type': 'application/json',
    accept: stream ? 'text/event-stream' : 'application/json',
    ...headers,
  });

  const listModels = async () => {
    const collected = [];
    let pageToken;
    for (let page = 0; page < 10; page += 1) {
      const url = appendQuery(`${root}/models`, {
        pageSize: '1000',
        ...(pageToken ? { pageToken } : {}),
      });
      const { payload } = await client.requestJson(url, {
        method: 'GET',
        headers: requestHeaders(),
      });
      const data = Array.isArray(payload?.models) ? payload.models : [];
      for (const model of data) {
        const methods = model?.supportedGenerationMethods ?? [];
        if (
          typeof model?.name === 'string' &&
          (methods.length === 0 || methods.includes('generateContent'))
        ) {
          collected.push(model.name.replace(/^models\//, ''));
        }
      }
      if (typeof payload?.nextPageToken !== 'string') {
        break;
      }
      pageToken = payload.nextPageToken;
    }
    return collected;
  };

  const chatCompletion = async (request) => {
    const url = `${root}/${modelPath(request.model)}:generateContent`;
    const { payload } = await client.requestJson(url, {
      method: 'POST',
      headers: requestHeaders(),
      body: JSON.stringify(buildBody(request)),
      signal: request.signal,
    });
    return toChatResult(payload);
  };

  const chatCompletionStream = async function* chatCompletionStream(request) {
    const url = appendQuery(
      `${root}/${modelPath(request.model)}:streamGenerateContent`,
      { alt: 'sse' }
    );
    const response = await client.requestStream(url, {
      method: 'POST',
      headers: requestHeaders(true),
      body: JSON.stringify(buildBody(request)),
      signal: request.signal,
    });
    for await (const event of parseSse(response)) {
      const payload = parseSseJson(event.data);
      for (const chunk of streamChunks(payload)) {
        yield chunk;
      }
    }
  };

  const embeddings = async (request) => {
    const inputs = Array.isArray(request.input)
      ? request.input
      : [request.input];
    const path = `${root}/${modelPath(request.model)}:batchEmbedContents`;
    const body = {
      requests: inputs.map((input) => ({
        model: modelPath(request.model),
        content: { parts: [{ text: contentToText(input) }] },
        ...(request.dimensions !== undefined
          ? { outputDimensionality: request.dimensions }
          : {}),
      })),
    };
    const { payload } = await client.requestJson(path, {
      method: 'POST',
      headers: requestHeaders(),
      body: JSON.stringify(body),
      signal: request.signal,
    });
    const embeddings = Array.isArray(payload?.embeddings)
      ? payload.embeddings
      : [];
    return {
      object: 'list',
      data: embeddings.map((entry, index) => ({
        object: 'embedding',
        index,
        embedding: Array.isArray(entry?.values) ? entry.values : [],
      })),
      model: request.model,
      usage: normalizeUsage(payload?.usageMetadata),
    };
  };

  const provider = {
    name,
    chatCompletion,
    chatCompletionStream,
    embeddings,
    allowUnknownModels,
  };
  if (Array.isArray(models) && models.length > 0) {
    provider.models = models;
  } else {
    provider.listModels = listModels;
  }
  return provider;
}

/**
 * Translate a Gemini API error payload into a provider error.
 *
 * @param {object} payload - Gemini error body
 * @returns {ProviderError} Normalized error
 */
export function googleError(payload) {
  const message = payload?.error?.message ?? 'Gemini request failed';
  const status = Number(payload?.error?.code) || 502;
  return new ProviderError(message, {
    status,
    code: payload?.error?.status ?? 'upstream_error',
    retryable: status === 429 || status >= 500,
  });
}
