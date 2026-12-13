/**
 * OpenAI-compatible HTTP API server.
 *
 * Exposes the OpenAI surface clients expect:
 * `GET /v1/models`, `GET /v1/models/{model}`, `POST /v1/chat/completions`,
 * `POST /v1/responses`, `POST /v1/embeddings`, and health probes.
 *
 * Production controls are opt-in: bearer authentication, CORS allowlists,
 * in-memory rate limiting, request IDs, structured logs, request timeouts, and
 * a configurable body limit. Streaming is supported for both chat completions
 * and the Responses dialect, including provider fallback before the first
 * byte is written.
 */

import { createServer } from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';

import {
  ChatRequestError,
  buildChatCompletionResponse,
  buildErrorResponse,
  createCompletionId,
  validateChatRequest,
} from './chat-completion.js';
import {
  buildResponsesResponse,
  createResponseId,
  validateResponsesRequest,
} from './responses.js';
import {
  buildEmbeddingsResponse,
  validateEmbeddingsRequest,
} from './embeddings.js';
import {
  listModels,
  resolveModelCandidates,
  resolveModelRoute,
} from './providers/registry.js';
import { ProviderError, toProviderError } from './providers/errors.js';
import {
  buildChatCompletionChunk,
  createSseWriter,
  singleChunkStream,
} from './streaming.js';

const DEFAULT_BODY_LIMIT_BYTES = 1024 * 1024;
const DEFAULT_REQUEST_TIMEOUT_MS = 120000;
const MAX_REQUEST_ID_LENGTH = 128;

class HttpError extends Error {
  constructor(message, { status = 400, type, code, retryAfterMs } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.type = type;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sendJson(response, status, payload, headers = {}) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    ...headers,
  });
  response.end(body);
}

function sendError(response, status, message, options = {}) {
  const { type, code, retryAfterMs, headers = {} } = options;
  const extra = { ...headers };
  if (retryAfterMs !== undefined) {
    extra['retry-after'] = String(Math.max(1, Math.ceil(retryAfterMs / 1000)));
  }
  sendJson(
    response,
    status,
    buildErrorResponse(message, { type, code }),
    extra
  );
}

function readBody(request, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    request.on('data', (chunk) => {
      if (settled) {
        return;
      }
      total += chunk.length;
      if (total > limit) {
        settled = true;
        reject(
          new HttpError(`request body exceeds the ${limit} byte limit`, {
            status: 413,
            code: 'request_too_large',
          })
        );
        request.resume();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks).toString('utf8'));
      }
    });
    request.on('error', (error) => {
      if (!settled) {
        settled = true;
        reject(error);
      }
    });
  });
}

async function parseJsonBody(request, limit) {
  const text = await readBody(request, limit);
  if (text.trim() === '') {
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new HttpError(`Malformed JSON body: ${error.message}`, {
      status: 400,
      code: 'invalid_json',
    });
  }
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  if (a.length !== b.length) {
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

function normalizeAuth(apiKeys) {
  if (apiKeys === undefined || apiKeys === null) {
    return null;
  }
  if (typeof apiKeys === 'function') {
    return async (token) => Boolean(await apiKeys(token));
  }
  const keys = Array.isArray(apiKeys)
    ? apiKeys
    : isPlainObject(apiKeys) && Array.isArray(apiKeys.keys)
      ? apiKeys.keys
      : [apiKeys];
  const usable = keys.filter((key) => typeof key === 'string' && key !== '');
  if (usable.length === 0) {
    return null;
  }
  return (token) =>
    typeof token === 'string' && usable.some((key) => safeEqual(token, key));
}

function extractBearerToken(authorization) {
  const trimmed = authorization.trim();
  if (trimmed.length <= 6 || trimmed.slice(0, 6).toLowerCase() !== 'bearer') {
    return undefined;
  }
  let start = 6;
  while (start < trimmed.length && /\s/.test(trimmed[start])) {
    start += 1;
  }
  // The scheme must be followed by whitespace and then a token.
  return start > 6 && start < trimmed.length ? trimmed.slice(start) : undefined;
}

function extractToken(request) {
  const authorization = request.headers.authorization;
  if (typeof authorization === 'string') {
    const token = extractBearerToken(authorization);
    if (token !== undefined) {
      return token;
    }
  }
  const apiKey = request.headers['x-api-key'];
  return typeof apiKey === 'string' && apiKey !== '' ? apiKey : undefined;
}

function normalizeCors(cors) {
  if (!cors) {
    return null;
  }
  if (cors === true) {
    return { origins: ['*'], credentials: false };
  }
  if (typeof cors === 'string') {
    return { origins: [cors], credentials: false };
  }
  if (Array.isArray(cors)) {
    return { origins: cors, credentials: false };
  }
  if (isPlainObject(cors)) {
    const origins = Array.isArray(cors.origins)
      ? cors.origins
      : [cors.origins ?? '*'];
    const credentials = cors.credentials === true;
    if (credentials && origins.includes('*')) {
      // Reflecting an arbitrary origin with credentials would let any site
      // make credentialed requests; require an explicit origin allowlist.
      throw new TypeError(
        'cors credentials require explicit origins (the wildcard "*" is not allowed)'
      );
    }
    return {
      origins,
      credentials,
      maxAge: cors.maxAge,
    };
  }
  return { origins: ['*'], credentials: false };
}

function applyCors(request, response, cors) {
  if (!cors) {
    return;
  }
  const origin = request.headers.origin;
  response.setHeader('vary', 'origin');
  response.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  response.setHeader(
    'access-control-allow-headers',
    'authorization, content-type, x-api-key, x-request-id'
  );
  response.setHeader(
    'access-control-expose-headers',
    'x-request-id, x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, retry-after'
  );
  const wildcard = cors.origins.includes('*');
  // Credentialed responses may only reflect an origin that appears in the
  // explicit allowlist; the wildcard never combines with credentials.
  const allowedOrigin =
    typeof origin === 'string' && cors.origins.includes(origin)
      ? origin
      : wildcard && !cors.credentials
        ? '*'
        : undefined;
  if (allowedOrigin === undefined) {
    return;
  }
  response.setHeader('access-control-allow-origin', allowedOrigin);
  if (cors.credentials) {
    response.setHeader('access-control-allow-credentials', 'true');
  }
  if (cors.maxAge !== undefined) {
    response.setHeader('access-control-max-age', String(cors.maxAge));
  }
}

function normalizeRateLimit(rateLimit) {
  if (!rateLimit) {
    return null;
  }
  const max = Number(rateLimit.max);
  const windowMs = Number(rateLimit.windowMs ?? 60000);
  if (!Number.isFinite(max) || max <= 0 || !Number.isFinite(windowMs)) {
    throw new TypeError(
      'rateLimit.max and rateLimit.windowMs must be positive'
    );
  }
  return { max, windowMs };
}

function clientAddress(request, trustProxy) {
  if (trustProxy) {
    const forwarded = request.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded !== '') {
      return forwarded.split(',')[0].trim();
    }
  }
  return request.socket?.remoteAddress ?? 'unknown';
}

function rateLimitKey(request, token, trustProxy) {
  return token ? `key:${token}` : `ip:${clientAddress(request, trustProxy)}`;
}

function consumeRateLimit(store, key, config) {
  const now = Date.now();
  const entry = store.get(key);
  if (!entry || entry.resetAt <= now) {
    const created = { count: 1, resetAt: now + config.windowMs };
    store.set(key, created);
    return {
      allowed: true,
      limit: config.max,
      remaining: config.max - 1,
      resetAt: created.resetAt,
    };
  }
  if (entry.count >= config.max) {
    return {
      allowed: false,
      limit: config.max,
      remaining: 0,
      resetAt: entry.resetAt,
    };
  }
  entry.count += 1;
  return {
    allowed: true,
    limit: config.max,
    remaining: config.max - entry.count,
    resetAt: entry.resetAt,
  };
}

function rateLimitHeaders(result) {
  return {
    'x-ratelimit-limit': String(result.limit),
    'x-ratelimit-remaining': String(result.remaining),
    'x-ratelimit-reset': String(Math.ceil(result.resetAt / 1000)),
  };
}

function requestIdFor(request) {
  const supplied = request.headers['x-request-id'];
  if (
    typeof supplied === 'string' &&
    supplied.length > 0 &&
    supplied.length <= MAX_REQUEST_ID_LENGTH &&
    /^[A-Za-z0-9._-]+$/.test(supplied)
  ) {
    return supplied;
  }
  return randomUUID();
}

function logEvent(context, level, fields) {
  const logger = context.logger;
  if (!logger) {
    return;
  }
  const sink = logger[level] ?? logger.info;
  if (typeof sink === 'function') {
    sink.call(logger, { ...context.baseLog, ...fields });
  }
}

function statusForProviderError(error) {
  if (error.code === 'timeout') {
    return 504;
  }
  if (error.status === 429) {
    return 429;
  }
  if (error.status === 400 || error.status === 422) {
    return 400;
  }
  if (error.status === 404) {
    return 404;
  }
  return 502;
}

function typeForProviderError(status) {
  if (status === 429) {
    return 'rate_limit_error';
  }
  if (status === 404) {
    return 'invalid_request_error';
  }
  return status >= 500 ? 'api_error' : 'invalid_request_error';
}

async function executeWithFallback(candidates, call, { signal } = {}) {
  let lastError;
  for (const candidate of candidates) {
    if (signal?.aborted) {
      throw new ProviderError('Request aborted by the client', {
        status: 499,
        code: 'request_aborted',
        retryable: false,
      });
    }
    try {
      const result = await call(candidate);
      return { route: candidate, result };
    } catch (error) {
      lastError = toProviderError(error, {
        provider: candidate.provider.name,
      });
      if (!lastError.retryable) {
        throw lastError;
      }
    }
  }
  throw lastError;
}

async function openStream(candidates, request, signal) {
  let lastError;
  for (const candidate of candidates) {
    if (signal?.aborted) {
      throw new ProviderError('Request aborted by the client', {
        status: 499,
        code: 'request_aborted',
        retryable: false,
      });
    }
    try {
      const provider = candidate.provider;
      const providerRequest = {
        ...request,
        model: candidate.model,
        signal,
      };
      const source =
        typeof provider.chatCompletionStream === 'function'
          ? provider.chatCompletionStream(providerRequest)
          : singleChunkStream(await provider.chatCompletion(providerRequest));
      const iterator = source[Symbol.asyncIterator]();
      const first = await iterator.next();
      return { route: candidate, iterator, first };
    } catch (error) {
      lastError = toProviderError(error, {
        provider: candidate.provider.name,
      });
      if (!lastError.retryable) {
        throw lastError;
      }
    }
  }
  throw lastError;
}

function writeChatChunk(writer, ids, delta, finishReason) {
  writer.data(
    buildChatCompletionChunk({
      ...ids,
      delta,
      ...(finishReason === undefined ? {} : { finishReason }),
    })
  );
}

function writeStreamChunk(writer, ids, chunk) {
  if (chunk.contentDelta !== undefined) {
    writeChatChunk(writer, ids, { content: chunk.contentDelta });
  }
  if (chunk.reasoningDelta !== undefined) {
    writeChatChunk(writer, ids, { reasoning_content: chunk.reasoningDelta });
  }
  if (Array.isArray(chunk.toolCallDeltas) && chunk.toolCallDeltas.length > 0) {
    writeChatChunk(writer, ids, { tool_calls: chunk.toolCallDeltas });
  }
  if (Array.isArray(chunk.toolCalls) && chunk.toolCalls.length > 0) {
    writeChatChunk(writer, ids, {
      tool_calls: chunk.toolCalls.map((call, index) => ({
        index,
        id: call.id,
        type: 'function',
        function: call.function,
      })),
    });
  }
}

async function writeChatStream({ context, opened, request, model, signal }) {
  const response = context.response;
  const writer = createSseWriter(response);
  const ids = {
    id: createCompletionId(),
    model,
    created: Math.floor(Date.now() / 1000),
  };
  let usage;
  let finished = false;
  writeChatChunk(writer, ids, { role: 'assistant', content: '' });
  try {
    let step = opened.first;
    for (;;) {
      if (step.done || signal?.aborted) {
        break;
      }
      const chunk = step.value ?? {};
      writeStreamChunk(writer, ids, chunk);
      if (chunk.usage) {
        usage = chunk.usage;
      }
      if (chunk.finishReason) {
        writeChatChunk(writer, ids, {}, chunk.finishReason);
        finished = true;
      }
      step = await opened.iterator.next();
    }
    if (!finished) {
      writeChatChunk(writer, ids, {}, 'stop');
    }
    if (usage && request.streamIncludeUsage) {
      writer.data({
        ...ids,
        object: 'chat.completion.chunk',
        choices: [],
        usage,
      });
    }
    writer.data('[DONE]');
    writer.end();
  } catch (error) {
    const normalized = toProviderError(error, {
      provider: opened.route.provider.name,
    });
    writer.data({
      error: {
        message: normalized.message,
        type: 'api_error',
        code: normalized.code ?? 'upstream_error',
      },
    });
    writer.data('[DONE]');
    writer.end();
    logEvent(context, 'warn', {
      event: 'stream_error',
      message: normalized.message,
    });
  }
}

function responsesEvent(writer, type, payload) {
  writer.event(type, { type, ...payload });
}

function createResponsesStreamState({ id, model, created }) {
  return {
    id,
    model,
    created,
    text: '',
    message: null,
    contentIndex: 0,
    outputIndex: 0,
    tools: new Map(),
    usage: undefined,
  };
}

function ensureResponseMessage(writer, state) {
  if (state.message) {
    return state.message;
  }
  const item = {
    id: `msg_${randomUUID()}`,
    type: 'message',
    status: 'in_progress',
    role: 'assistant',
    content: [],
  };
  state.message = { ...item, outputIndex: state.outputIndex };
  responsesEvent(writer, 'response.output_item.added', {
    output_index: state.outputIndex,
    item,
  });
  responsesEvent(writer, 'response.content_part.added', {
    item_id: item.id,
    output_index: state.outputIndex,
    content_index: state.contentIndex,
    part: { type: 'output_text', text: '', annotations: [] },
  });
  state.outputIndex += 1;
  return state.message;
}

function appendResponseText(writer, state, delta) {
  const message = ensureResponseMessage(writer, state);
  state.text += delta;
  responsesEvent(writer, 'response.output_text.delta', {
    item_id: message.id,
    output_index: message.outputIndex,
    content_index: state.contentIndex,
    delta,
    logprobs: [],
  });
}

function ensureToolCall(writer, state, delta) {
  const index = Number.isInteger(delta.index) ? delta.index : 0;
  let tool = state.tools.get(index);
  if (!tool) {
    const callId = delta.id ?? `call_${randomUUID()}`;
    const name = delta.function?.name ?? '';
    const item = {
      id: `fc_${randomUUID()}`,
      type: 'function_call',
      status: 'in_progress',
      call_id: callId,
      name,
      arguments: '',
    };
    tool = {
      index,
      item,
      outputIndex: state.outputIndex,
      arguments: '',
    };
    state.outputIndex += 1;
    state.tools.set(index, tool);
    responsesEvent(writer, 'response.output_item.added', {
      output_index: tool.outputIndex,
      item,
    });
  }
  if (delta.function?.name && tool.item.name === '') {
    tool.item.name = delta.function.name;
  }
  const fragment = delta.function?.arguments;
  if (typeof fragment === 'string' && fragment !== '') {
    tool.arguments += fragment;
    responsesEvent(writer, 'response.function_call_arguments.delta', {
      item_id: tool.item.id,
      output_index: tool.outputIndex,
      delta: fragment,
    });
  }
  return tool;
}

function finishResponsesStream(writer, state, finishReason) {
  if (!state.message && state.tools.size === 0) {
    ensureResponseMessage(writer, state);
  }
  if (state.message) {
    responsesEvent(writer, 'response.output_text.done', {
      item_id: state.message.id,
      output_index: state.message.outputIndex,
      content_index: state.contentIndex,
      text: state.text,
      logprobs: [],
    });
    responsesEvent(writer, 'response.content_part.done', {
      item_id: state.message.id,
      output_index: state.message.outputIndex,
      content_index: state.contentIndex,
      part: {
        type: 'output_text',
        text: state.text,
        annotations: [],
      },
    });
    responsesEvent(writer, 'response.output_item.done', {
      output_index: state.message.outputIndex,
      item: {
        id: state.message.id,
        type: 'message',
        status: 'completed',
        role: 'assistant',
        content: [
          {
            type: 'output_text',
            text: state.text,
            annotations: [],
          },
        ],
      },
    });
  }
  const toolCalls = [];
  for (const tool of [...state.tools.values()].sort(
    (left, right) => left.index - right.index
  )) {
    responsesEvent(writer, 'response.function_call_arguments.done', {
      item_id: tool.item.id,
      output_index: tool.outputIndex,
      arguments: tool.arguments,
    });
    responsesEvent(writer, 'response.output_item.done', {
      output_index: tool.outputIndex,
      item: {
        ...tool.item,
        status: 'completed',
        arguments: tool.arguments,
      },
    });
    toolCalls.push({
      id: tool.item.call_id,
      type: 'function',
      function: { name: tool.item.name, arguments: tool.arguments },
    });
  }
  const finalResponse = buildResponsesResponse({
    id: state.id,
    model: state.model,
    created: state.created,
    content: state.text,
    finishReason,
    usage: state.usage,
    toolCalls,
  });
  responsesEvent(writer, 'response.completed', { response: finalResponse });
  writer.end();
}

async function writeResponsesStream({ response, opened, model, signal }) {
  const writer = createSseWriter(response);
  const state = createResponsesStreamState({
    id: createResponseId(),
    model,
    created: Math.floor(Date.now() / 1000),
  });
  const inProgress = {
    id: state.id,
    object: 'response',
    created_at: state.created,
    status: 'in_progress',
    model,
    output: [],
  };
  responsesEvent(writer, 'response.created', { response: inProgress });
  responsesEvent(writer, 'response.in_progress', { response: inProgress });
  let finishReason = 'stop';
  try {
    let step = opened.first;
    for (;;) {
      if (step.done) {
        break;
      }
      const chunk = step.value ?? {};
      if (chunk.contentDelta !== undefined) {
        appendResponseText(writer, state, chunk.contentDelta);
      }
      if (Array.isArray(chunk.toolCallDeltas)) {
        for (const delta of chunk.toolCallDeltas) {
          ensureToolCall(writer, state, delta);
        }
      }
      if (Array.isArray(chunk.toolCalls)) {
        for (const call of chunk.toolCalls) {
          ensureToolCall(writer, state, {
            id: call.id,
            type: 'function',
            function: call.function,
          });
        }
      }
      if (chunk.usage) {
        state.usage = chunk.usage;
      }
      if (chunk.finishReason) {
        finishReason = chunk.finishReason;
      }
      if (signal?.aborted) {
        break;
      }
      step = await opened.iterator.next();
    }
    finishResponsesStream(writer, state, finishReason);
  } catch (error) {
    const normalized = toProviderError(error, {
      provider: opened.route.provider.name,
    });
    responsesEvent(writer, 'error', {
      message: normalized.message,
      code: normalized.code ?? 'upstream_error',
    });
    writer.end();
  }
}

async function handleChatCompletions(context) {
  const request = validateChatRequest(
    await parseJsonBody(context.request, context.bodyLimitBytes)
  );
  request.signal = context.signal;
  const candidates = await resolveModelCandidates(
    context.registry,
    request.model,
    { fallbacks: context.fallbacks }
  );
  if (candidates.length === 0) {
    throw new HttpError(`Unknown model: ${request.model}`, {
      status: 400,
      type: 'model_not_found',
      code: 'model_not_found',
    });
  }
  const first = candidates[0];
  context.baseLog.model = first.model;
  context.baseLog.provider = first.provider.name;
  if (request.stream) {
    const opened = await openStream(candidates, request, context.signal);
    context.baseLog.model = opened.route.model;
    context.baseLog.provider = opened.route.provider.name;
    context.baseLog.stream = true;
    await writeChatStream({
      context,
      opened,
      request,
      model: opened.route.model,
      signal: context.signal,
    });
    return;
  }
  const { route, result } = await executeWithFallback(candidates, (candidate) =>
    candidate.provider.chatCompletion({
      ...request,
      model: candidate.model,
      signal: context.signal,
    })
  );
  context.baseLog.model = route.model;
  context.baseLog.provider = route.provider.name;
  sendJson(
    context.response,
    200,
    buildChatCompletionResponse({
      id: createCompletionId(),
      model: route.model,
      created: Math.floor(Date.now() / 1000),
      content: result.content,
      finishReason: result.finishReason,
      usage: result.usage,
      toolCalls: result.toolCalls,
      reasoning: result.reasoning,
    })
  );
}

async function handleResponses(context) {
  const request = validateResponsesRequest(
    await parseJsonBody(context.request, context.bodyLimitBytes)
  );
  request.signal = context.signal;
  const candidates = await resolveModelCandidates(
    context.registry,
    request.model,
    { fallbacks: context.fallbacks }
  );
  if (candidates.length === 0) {
    throw new HttpError(`Unknown model: ${request.model}`, {
      status: 400,
      type: 'model_not_found',
      code: 'model_not_found',
    });
  }
  const first = candidates[0];
  context.baseLog.model = first.model;
  context.baseLog.provider = first.provider.name;
  if (request.stream) {
    const opened = await openStream(candidates, request, context.signal);
    context.baseLog.model = opened.route.model;
    context.baseLog.provider = opened.route.provider.name;
    context.baseLog.stream = true;
    await writeResponsesStream({
      response: context.response,
      opened,
      model: opened.route.model,
      signal: context.signal,
    });
    return;
  }
  const { route, result } = await executeWithFallback(candidates, (candidate) =>
    candidate.provider.chatCompletion({
      ...request,
      model: candidate.model,
      signal: context.signal,
    })
  );
  context.baseLog.model = route.model;
  context.baseLog.provider = route.provider.name;
  sendJson(
    context.response,
    200,
    buildResponsesResponse({
      id: createResponseId(),
      model: route.model,
      created: Math.floor(Date.now() / 1000),
      content: result.content,
      finishReason: result.finishReason,
      usage: result.usage,
      toolCalls: result.toolCalls,
    })
  );
}

async function handleEmbeddings(context) {
  const request = validateEmbeddingsRequest(
    await parseJsonBody(context.request, context.bodyLimitBytes)
  );
  request.signal = context.signal;
  const candidates = await resolveModelCandidates(
    context.registry,
    request.model,
    { fallbacks: context.fallbacks }
  );
  if (candidates.length === 0) {
    throw new HttpError(`Unknown model: ${request.model}`, {
      status: 400,
      type: 'model_not_found',
      code: 'model_not_found',
    });
  }
  let lastError;
  for (const candidate of candidates) {
    const provider = candidate.provider;
    if (typeof provider.embeddings !== 'function') {
      lastError = new HttpError(
        `Provider "${provider.name}" does not support embeddings`,
        { status: 400, code: 'model_not_supported' }
      );
      continue;
    }
    try {
      const result = await provider.embeddings({
        ...request,
        model: candidate.model,
        signal: context.signal,
      });
      context.baseLog.model = candidate.model;
      context.baseLog.provider = provider.name;
      sendJson(
        context.response,
        200,
        buildEmbeddingsResponse({
          data: result.data,
          model: result.model ?? candidate.model,
          usage: result.usage,
        })
      );
      return;
    } catch (error) {
      lastError = toProviderError(error, { provider: provider.name });
      if (!lastError.retryable) {
        throw lastError;
      }
    }
  }
  throw lastError;
}

async function handleModels(context) {
  const filter = context.url.searchParams.get('provider');
  if (filter && !context.registry.get(filter)) {
    throw new ChatRequestError(`Unknown provider: ${filter}`, 400);
  }
  const records = await listModels(context.registry);
  const created = context.startedAt;
  const data = records
    .filter((record) => !filter || record.provider === filter)
    .map((record) => ({
      id: record.id,
      object: 'model',
      created,
      owned_by: record.provider,
    }));
  sendJson(context.response, 200, { object: 'list', data });
}

async function handleModelRetrieve(context) {
  const model = decodeURIComponent(context.path.slice('/v1/models/'.length));
  const route = await resolveModelRoute(context.registry, model);
  if (!route) {
    throw new HttpError(`Unknown model: ${model}`, {
      status: 404,
      code: 'model_not_found',
    });
  }
  sendJson(context.response, 200, {
    id: model,
    object: 'model',
    created: context.startedAt,
    owned_by: route.provider.name,
  });
}

function healthPayload(context) {
  return {
    status: 'ok',
    providers: context.registry.list().length,
    uptime_seconds: Math.round((Date.now() - context.startedAt * 1000) / 1000),
  };
}

function servicePayload() {
  return {
    name: 'any-ai-api',
    object: 'service',
    routes: [
      'GET /v1/models',
      'GET /v1/models/{model}',
      'POST /v1/chat/completions',
      'POST /v1/responses',
      'POST /v1/embeddings',
      'GET /health',
    ],
  };
}

const HEALTH_PATHS = new Set(['/health', '/healthz', '/v1/health']);

const ROUTE_HANDLERS = {
  'GET /v1/models': handleModels,
  'POST /v1/chat/completions': handleChatCompletions,
  'POST /v1/responses': handleResponses,
  'POST /v1/embeddings': handleEmbeddings,
};

async function dispatchRoute(context) {
  const { request, path } = context;
  const handler = ROUTE_HANDLERS[`${request.method} ${path}`];
  if (handler) {
    await handler(context);
    return true;
  }
  if (request.method === 'GET' && path.startsWith('/v1/models/')) {
    await handleModelRetrieve(context);
    return true;
  }
  return false;
}

async function routeRequest(context) {
  const { request, response, path } = context;
  if (request.method === 'OPTIONS') {
    response.writeHead(204);
    response.end();
    return;
  }
  if (request.method === 'GET' && HEALTH_PATHS.has(path)) {
    sendJson(response, 200, healthPayload(context));
    return;
  }
  if (request.method === 'GET' && path === '/') {
    sendJson(response, 200, servicePayload());
    return;
  }
  await authenticate(context);
  applyRateLimit(context);
  if (await dispatchRoute(context)) {
    return;
  }
  sendError(response, 404, `Unsupported route: ${request.method} ${path}`, {
    type: 'invalid_request_error',
    code: 'not_found',
  });
}

async function authenticate(context) {
  if (!context.auth) {
    return;
  }
  const token = extractToken(context.request);
  context.baseLog.authenticated = true;
  if (!(await context.auth(token))) {
    throw new HttpError('Invalid or missing API key', {
      status: 401,
      code: 'invalid_api_key',
    });
  }
}

function applyRateLimit(context) {
  if (!context.rateLimit) {
    return;
  }
  const token = extractToken(context.request);
  const key = rateLimitKey(context.request, token, context.trustProxy);
  const result = consumeRateLimit(context.rateStore, key, context.rateLimit);
  for (const [header, value] of Object.entries(rateLimitHeaders(result))) {
    context.response.setHeader(header, value);
  }
  if (!result.allowed) {
    throw new HttpError('Rate limit exceeded. Try again later.', {
      status: 429,
      code: 'rate_limit_exceeded',
      type: 'rate_limit_error',
      retryAfterMs: result.resetAt - Date.now(),
    });
  }
}

function handleHttpError(context, error) {
  if (error instanceof HttpError) {
    sendError(context.response, error.status, error.message, {
      type: error.type,
      code: error.code,
      retryAfterMs: error.retryAfterMs,
      headers: context.requestId
        ? { 'x-request-id': context.requestId }
        : undefined,
    });
    return;
  }
  if (error instanceof ChatRequestError) {
    sendError(context.response, error.status ?? 400, error.message, {
      type: 'invalid_request_error',
      code: error.code,
    });
    return;
  }
  if (error instanceof ProviderError) {
    const status = statusForProviderError(error);
    sendError(
      context.response,
      status,
      `Provider "${error.provider ?? 'unknown'}" failed: ${error.message}`,
      {
        type: typeForProviderError(status),
        code: status === 404 ? 'model_not_found' : error.code,
        retryAfterMs: error.retryAfterMs,
      }
    );
    return;
  }
  sendError(context.response, 500, `Internal server error: ${error.message}`, {
    type: 'api_error',
  });
}

/**
 * Create the API server without starting it.
 *
 * @param {object} options
 * @param {object} options.registry - Registry created by createProviderRegistry
 * @param {string[]|string|Function} [options.apiKeys] - Required client keys
 * @param {boolean|string|string[]|object} [options.cors] - CORS policy
 * @param {object} [options.rateLimit] - `{ max, windowMs }`
 * @param {object|false} [options.logger] - Logger with info/warn/error
 * @param {number} [options.bodyLimitBytes] - Request body limit
 * @param {number} [options.requestTimeoutMs] - Abort slow requests
 * @param {boolean} [options.trustProxy] - Trust `x-forwarded-for`
 * @param {Record<string,string[]>} [options.fallbacks] - Fallback chains
 * @returns {{ server: object, close: () => Promise<void> }} Server handle
 */
export function createApiServer({
  registry,
  apiKeys,
  cors = false,
  rateLimit,
  logger = false,
  bodyLimitBytes = DEFAULT_BODY_LIMIT_BYTES,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  trustProxy = false,
  fallbacks,
} = {}) {
  if (!registry || typeof registry.list !== 'function') {
    throw new TypeError('registry is required');
  }
  const auth = normalizeAuth(apiKeys);
  const corsPolicy = normalizeCors(cors);
  const rateLimitPolicy = normalizeRateLimit(rateLimit);
  const rateStore = new Map();
  const startedAt = Math.floor(Date.now() / 1000);
  const sockets = new Set();

  const server = createServer((request, response) => {
    response.on('error', () => {});
    const startedAtMs = Date.now();
    const requestId = requestIdFor(request);
    response.setHeader('x-request-id', requestId);
    applyCors(request, response, corsPolicy);
    const url = new globalThis.URL(
      request.url,
      `http://${request.headers.host ?? 'localhost'}`
    );
    const context = {
      request,
      response,
      path: url.pathname,
      url,
      registry,
      auth,
      rateLimit: rateLimitPolicy,
      rateStore,
      trustProxy,
      bodyLimitBytes,
      requestTimeoutMs,
      logger,
      fallbacks,
      startedAt,
      requestId,
      baseLog: {
        event: 'request',
        request_id: requestId,
        method: request.method,
        path: url.pathname,
      },
      signal: undefined,
    };
    const controller = new AbortController();
    context.signal = controller.signal;
    const timer = globalThis.setTimeout(() => {
      controller.abort(new Error('request timed out'));
    }, requestTimeoutMs);
    response.on('close', () => {
      globalThis.clearTimeout(timer);
      if (!response.writableEnded) {
        controller.abort(new Error('client disconnected'));
      }
    });
    response.on('finish', () => {
      globalThis.clearTimeout(timer);
      logEvent(context, 'info', {
        status: response.statusCode,
        duration_ms: Date.now() - startedAtMs,
      });
    });
    routeRequest(context)
      .catch((error) => {
        if (response.headersSent) {
          response.end();
          return;
        }
        logEvent(context, 'warn', {
          error: error.message,
          status: error.status ?? 500,
        });
        handleHttpError(context, error);
      })
      .finally(() => {
        globalThis.clearTimeout(timer);
      });
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => {
      sockets.delete(socket);
    });
  });

  const close = () =>
    new Promise((resolve, reject) => {
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
      for (const socket of sockets) {
        socket.destroy();
      }
    });

  return { server, close };
}

/**
 * Create and start the API server.
 *
 * @param {object} options - createApiServer options plus listen options
 * @param {number} [options.port] - Port to bind (0 picks a free port)
 * @param {string} [options.host] - Hostname to bind (default: 127.0.0.1)
 * @returns {Promise<object>} Handle with server, close(), port, and baseUrl
 */
export async function startServer({
  registry,
  port = 3000,
  host = '127.0.0.1',
  ...serverOptions
} = {}) {
  const { server, close } = createApiServer({ registry, ...serverOptions });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const address = server.address();
  return {
    server,
    close,
    port: address.port,
    baseUrl: `http://${host}:${address.port}`,
  };
}
