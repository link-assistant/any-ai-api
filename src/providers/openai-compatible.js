/**
 * Provider for any upstream that speaks the OpenAI chat completions protocol:
 * OpenAI itself, DeepSeek, OpenRouter, Groq, Mistral, xAI, Together, local
 * servers, and many more. The `catalog` module ships ready-made presets for
 * the best-known endpoints.
 *
 * The provider forwards the OpenAI request shape it receives (messages, tools,
 * sampling parameters, structured output, and so on), normalizes the response
 * into the library's provider result, and can proxy SSE streams and
 * embeddings. Requests get a timeout, bounded retries, and redacted errors.
 *
 * Terms-of-service notice: point this provider only at endpoints you are
 * allowed to use. Automating a provider's website without permission can
 * violate its terms of service; prefer official API access.
 */

import { createHttpClient } from './http.js';
import {
  contentToText,
  mapFinishReason,
  normalizeToolCalls,
  normalizeUsage,
} from './format.js';
import { parseSse, parseSseJson } from '../streaming.js';

function normalizeRoot(baseUrl) {
  if (typeof baseUrl !== 'string' || baseUrl.trim() === '') {
    throw new TypeError('baseUrl is required');
  }
  let root = baseUrl.trim();
  while (root.endsWith('/')) {
    root = root.slice(0, -1);
  }
  return root;
}

/**
 * Append query parameters to a URL.
 *
 * @param {string} url - Base URL
 * @param {Record<string, string>} [query] - Extra query parameters
 * @returns {string} URL with query parameters
 */
export function appendQuery(url, query) {
  if (!query || typeof query !== 'object') {
    return url;
  }
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null) {
      params.set(key, String(value));
    }
  }
  const text = params.toString();
  if (text === '') {
    return url;
  }
  return `${url}${url.includes('?') ? '&' : '?'}${text}`;
}

function resolveModel(modelMap, model) {
  if (typeof modelMap === 'function') {
    return modelMap(model);
  }
  if (
    modelMap &&
    typeof modelMap === 'object' &&
    typeof modelMap[model] === 'string'
  ) {
    return modelMap[model];
  }
  return model;
}

function buildHeaders({
  apiKey,
  auth,
  apiKeyHeader,
  apiKeyPrefix,
  organization,
  project,
  headers,
  stream = false,
  contentType = true,
}) {
  const result = {
    accept: stream ? 'text/event-stream' : 'application/json',
    ...(contentType ? { 'content-type': 'application/json' } : {}),
    ...headers,
  };
  if (apiKey) {
    const headerName =
      apiKeyHeader ?? (auth === 'bearer' ? 'authorization' : auth);
    if (headerName !== 'none') {
      const prefix = apiKeyPrefix ?? (auth === 'bearer' ? 'Bearer ' : '');
      result[headerName] = `${prefix}${apiKey}`;
    }
  }
  if (organization) {
    result['openai-organization'] = organization;
  }
  if (project) {
    result['openai-project'] = project;
  }
  return result;
}

function buildRequestBody({
  request,
  model,
  maxTokensField,
  extraBody,
  includeStream,
}) {
  const body = {
    ...(typeof extraBody === 'function' ? extraBody(request) : extraBody),
    model,
    messages: request.messages,
  };
  const optional = {
    temperature: request.temperature,
    top_p: request.topP,
    top_k: request.topK,
    stop: request.stop,
    n: request.n,
    presence_penalty: request.presencePenalty,
    frequency_penalty: request.frequencyPenalty,
    seed: request.seed,
    user: request.user,
    response_format: request.responseFormat,
    tools: request.tools,
    tool_choice: request.toolChoice,
    parallel_tool_calls: request.parallelToolCalls,
    reasoning_effort: request.reasoningEffort,
    logprobs: request.logprobs,
    top_logprobs: request.topLogprobs,
  };
  for (const [key, value] of Object.entries(optional)) {
    if (value !== undefined) {
      body[key] = value;
    }
  }
  if (request.maxTokens !== undefined) {
    body[maxTokensField] = request.maxTokens;
  }
  if (includeStream && request.stream) {
    body.stream = true;
    if (request.streamIncludeUsage) {
      body.stream_options = { include_usage: true };
    }
  }
  return body;
}

function toChatResult(payload) {
  const choice = Array.isArray(payload?.choices)
    ? payload.choices[0]
    : undefined;
  if (!choice) {
    throw new Error('Upstream response contained no choices');
  }
  const message = choice.message ?? {};
  const result = {
    content: contentToText(message.content),
    finishReason: mapFinishReason(choice.finish_reason),
  };
  const usage = normalizeUsage(payload.usage);
  if (usage) {
    result.usage = usage;
  }
  const toolCalls = normalizeToolCalls(message.tool_calls);
  if (toolCalls.length > 0) {
    result.toolCalls = toolCalls;
    if (result.finishReason === 'stop') {
      result.finishReason = 'tool_calls';
    }
  }
  if (typeof message.reasoning_content === 'string') {
    result.reasoning = message.reasoning_content;
  } else if (typeof message.reasoning === 'string') {
    result.reasoning = message.reasoning;
  }
  return result;
}

function normalizeToolCallDelta(toolCalls) {
  if (!Array.isArray(toolCalls)) {
    return undefined;
  }
  return toolCalls
    .filter((call) => call && typeof call === 'object')
    .map((call, index) => ({
      index: Number.isInteger(call.index) ? call.index : index,
      ...(call.id ? { id: call.id } : {}),
      type: 'function',
      function: {
        ...(call.function?.name ? { name: call.function.name } : {}),
        ...(call.function?.arguments !== undefined
          ? { arguments: call.function.arguments }
          : {}),
      },
    }));
}

function resolvePath(path, model) {
  return typeof path === 'function' ? path(model) : path;
}

function streamDelta(delta) {
  const chunk = {};
  if (delta?.content !== undefined) {
    chunk.contentDelta = contentToText(delta.content);
  }
  const reasoning = delta?.reasoning_content ?? delta?.reasoning;
  if (typeof reasoning === 'string') {
    chunk.reasoningDelta = reasoning;
  }
  const toolCalls = normalizeToolCallDelta(delta?.tool_calls);
  if (toolCalls && toolCalls.length > 0) {
    chunk.toolCallDeltas = toolCalls;
  }
  return chunk;
}

function toStreamChunk(payload) {
  const choice = Array.isArray(payload?.choices)
    ? payload.choices[0]
    : undefined;
  const chunk = streamDelta(choice?.delta);
  if (choice?.finish_reason) {
    chunk.finishReason = mapFinishReason(choice.finish_reason);
  }
  if (payload?.usage) {
    chunk.usage = normalizeUsage(payload.usage);
  }
  return chunk;
}

/**
 * Create a provider backed by an OpenAI-compatible HTTP endpoint.
 *
 * @param {object} options
 * @param {string} options.baseUrl - Endpoint root, e.g. `https://api.openai.com/v1`
 * @param {string} [options.name] - Provider name (default `openai-compatible`)
 * @param {string} [options.apiKey] - Upstream credential
 * @param {'bearer'|'api-key'|'x-api-key'|'none'} [options.auth] - Auth style
 * @param {string} [options.apiKeyHeader] - Custom auth header name
 * @param {string} [options.apiKeyPrefix] - Custom auth value prefix
 * @param {string} [options.organization] - OpenAI organization header
 * @param {string} [options.project] - OpenAI project header
 * @param {Record<string, string>} [options.headers] - Extra request headers
 * @param {Record<string, string>} [options.query] - Extra query parameters
 * @param {string[]} [options.models] - Static model list; when omitted, models
 *   are discovered from the upstream `GET /models` endpoint
 * @param {object|Function} [options.modelMap] - Rewrite a model id before the
 *   upstream call (Azure deployments, gateway aliases)
 * @param {string} [options.maxTokensField] - Upstream name for the token limit
 *   (`max_tokens` by default, `max_completion_tokens` for OpenAI reasoning models)
 * @param {object|Function} [options.extraBody] - Extra fields merged into every
 *   upstream request body
 * @param {string} [options.chatPath] - Chat path (default `/chat/completions`)
 * @param {string|null} [options.modelsPath] - Model list path (default `/models`)
 * @param {string} [options.embeddingsPath] - Embeddings path (default `/embeddings`)
 * @param {typeof fetch} [options.fetch] - fetch implementation (testing seam)
 * @param {number} [options.timeoutMs] - Per-request timeout
 * @param {number} [options.retries] - Transient-failure retries
 * @param {boolean} [options.allowUnknownModels] - Route `provider/model` even
 *   before the upstream model list is known (default true)
 * @returns {object} Provider that proxies chat completions upstream
 */
export function createOpenAiCompatibleProvider({
  baseUrl,
  name = 'openai-compatible',
  apiKey,
  auth = 'bearer',
  apiKeyHeader,
  apiKeyPrefix,
  organization,
  project,
  headers = {},
  query,
  models,
  modelMap,
  maxTokensField = 'max_tokens',
  extraBody,
  chatPath = '/chat/completions',
  modelsPath = '/models',
  embeddingsPath = '/embeddings',
  fetch: fetchImpl = globalThis.fetch,
  timeoutMs,
  retries,
  allowUnknownModels = true,
} = {}) {
  const root = normalizeRoot(baseUrl);
  if (typeof name !== 'string' || name === '') {
    throw new TypeError('name must be a non-empty string');
  }
  const client = createHttpClient({
    fetch: fetchImpl,
    timeoutMs,
    retries,
    provider: name,
    secrets: [apiKey].filter(Boolean),
  });

  const urlFor = (path) => appendQuery(`${root}${path}`, query);

  const requestHeaders = (stream = false) =>
    buildHeaders({
      apiKey,
      auth,
      apiKeyHeader,
      apiKeyPrefix,
      organization,
      project,
      headers,
      stream,
    });

  const listModels = async () => {
    if (!modelsPath) {
      return [];
    }
    const { payload } = await client.requestJson(urlFor(modelsPath), {
      method: 'GET',
      headers: requestHeaders(),
    });
    const data = Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload)
        ? payload
        : [];
    return data
      .map((model) => (typeof model === 'string' ? model : model?.id))
      .filter((id) => typeof id === 'string' && id !== '');
  };

  const chatCompletion = async (request) => {
    const upstreamModel = resolveModel(modelMap, request.model);
    const { payload } = await client.requestJson(
      urlFor(resolvePath(chatPath, upstreamModel)),
      {
        method: 'POST',
        headers: requestHeaders(),
        body: JSON.stringify(
          buildRequestBody({
            request,
            model: upstreamModel,
            maxTokensField,
            extraBody,
            includeStream: false,
          })
        ),
        signal: request.signal,
      }
    );
    return toChatResult(payload);
  };

  const chatCompletionStream = async function* chatCompletionStream(request) {
    const upstreamModel = resolveModel(modelMap, request.model);
    const response = await client.requestStream(
      urlFor(resolvePath(chatPath, upstreamModel)),
      {
        method: 'POST',
        headers: requestHeaders(true),
        body: JSON.stringify(
          buildRequestBody({
            request,
            model: upstreamModel,
            maxTokensField,
            extraBody,
            includeStream: true,
          })
        ),
        signal: request.signal,
      }
    );
    for await (const event of parseSse(response)) {
      const chunk = toStreamChunk(parseSseJson(event.data));
      if (Object.keys(chunk).length > 0) {
        yield chunk;
      }
    }
  };

  const embeddings = async (request) => {
    const upstreamModel = resolveModel(modelMap, request.model);
    const body = {
      model: upstreamModel,
      input: request.input,
      ...(request.encodingFormat === undefined
        ? {}
        : { encoding_format: request.encodingFormat }),
      ...(request.dimensions === undefined
        ? {}
        : { dimensions: request.dimensions }),
      ...(request.user === undefined ? {} : { user: request.user }),
    };
    const { payload } = await client.requestJson(
      urlFor(resolvePath(embeddingsPath, upstreamModel)),
      {
        method: 'POST',
        headers: requestHeaders(),
        body: JSON.stringify(body),
        signal: request.signal,
      }
    );
    return {
      object: 'list',
      data: Array.isArray(payload?.data) ? payload.data : [],
      model: payload?.model ?? upstreamModel,
      usage: normalizeUsage(payload?.usage),
    };
  };

  const modelSource =
    Array.isArray(models) && models.length > 0 ? { models } : { listModels };
  return {
    name,
    chatCompletion,
    chatCompletionStream,
    embeddings,
    allowUnknownModels,
    ...modelSource,
  };
}
