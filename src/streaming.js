/**
 * Server-sent event helpers.
 *
 * Providers expose normalized async iterables of stream chunks. The HTTP layer
 * turns them into OpenAI chat completion chunks or Responses API events; the
 * parser here reads upstream SSE streams without depending on Node APIs.
 */

import { ProviderError } from './providers/errors.js';

/**
 * Parse an SSE response body into events.
 *
 * @param {Response} response - fetch Response with an SSE body
 * @returns {AsyncGenerator<{ event?: string, data: string }>} Event stream
 */
export async function* parseSse(response) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    throw new ProviderError('Upstream response has no readable stream', {
      status: 502,
      code: 'invalid_upstream_response',
      retryable: false,
    });
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let eventName;
  let dataLines = [];

  const dispatch = function* dispatchEvent() {
    if (dataLines.length > 0) {
      const data = dataLines.join('\n');
      const event = eventName;
      eventName = undefined;
      dataLines = [];
      if (data !== '[DONE]') {
        yield { event, data };
      }
    } else {
      eventName = undefined;
    }
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line === '') {
          yield* dispatch();
        } else if (line.startsWith(':')) {
          continue;
        } else if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).replace(/^ /, ''));
        }
      }
    }
    yield* dispatch();
  } finally {
    try {
      await reader.cancel();
    } catch {
      // The client already disconnected; nothing left to release.
    }
  }
}

/**
 * Parse one upstream SSE data payload as JSON.
 *
 * @param {string} data - SSE data field
 * @returns {object} Parsed JSON payload
 */
export function parseSseJson(data) {
  try {
    return JSON.parse(data);
  } catch (error) {
    throw new ProviderError(`Upstream sent invalid SSE JSON: ${data}`, {
      status: 502,
      code: 'invalid_upstream_response',
      retryable: false,
      cause: error,
    });
  }
}

/**
 * Create a writer for an outgoing SSE response.
 *
 * @param {import('node:http').ServerResponse} response - HTTP response
 * @returns {object} Writer with `event`, `data`, `comment`, and `end`
 */
export function createSseWriter(response) {
  response.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  if (typeof response.flushHeaders === 'function') {
    response.flushHeaders();
  }

  const writeEvent = (event, data) => {
    response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const writeData = (data) => {
    const text = typeof data === 'string' ? data : JSON.stringify(data);
    response.write(`data: ${text}\n\n`);
  };
  const writeComment = (text) => {
    response.write(`: ${text}\n\n`);
  };
  const end = () => {
    response.end();
  };
  return { event: writeEvent, data: writeData, comment: writeComment, end };
}

/**
 * Build one OpenAI chat completion stream chunk.
 *
 * @param {object} options - Chunk fields
 * @returns {object} Streaming chunk in the OpenAI shape
 */
export function buildChatCompletionChunk({
  id,
  model,
  created,
  delta,
  finishReason,
  usage,
}) {
  const chunk = {
    id,
    object: 'chat.completion.chunk',
    created,
    model,
    choices: [
      {
        index: 0,
        delta,
        logprobs: null,
        finish_reason: finishReason ?? null,
      },
    ],
  };
  if (usage) {
    chunk.usage = usage;
  }
  return chunk;
}

/**
 * Turn a complete provider result into a one-chunk stream. Used for providers
 * that cannot stream (web access, custom providers) so `stream: true` still
 * works for every registered provider.
 *
 * @param {object} result - Normalized provider result
 * @returns {AsyncGenerator<object>} One content chunk and one finish chunk
 */
export async function* singleChunkStream(result) {
  if (result.content) {
    yield { contentDelta: result.content };
  }
  if (Array.isArray(result.toolCalls) && result.toolCalls.length > 0) {
    yield { toolCalls: result.toolCalls };
  }
  yield { finishReason: result.finishReason ?? 'stop', usage: result.usage };
}
