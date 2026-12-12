/**
 * OpenAI-compatible HTTP API server.
 *
 * Exposes `GET /v1/models`, `POST /v1/chat/completions`, and
 * `POST /v1/responses` backed by any registered provider. Uses only Node
 * built-ins available on Node.js, Bun, and Deno, so the same server runs on
 * all three runtimes.
 */

import { createServer } from 'node:http';

import {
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
  listProviderModels,
  resolveModelProvider,
} from './providers/registry.js';

const MAX_BODY_BYTES = 1024 * 1024;

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  response.end(body);
}

function sendError(response, status, message, type) {
  sendJson(response, status, buildErrorResponse(message, { type }));
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('request body exceeds the 1 MB limit'));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', reject);
  });
}

async function parseJsonBody(request) {
  const text = await readBody(request);
  if (text.trim() === '') {
    return undefined;
  }
  return JSON.parse(text);
}

async function listModelsPayload(registry) {
  const created = Math.floor(Date.now() / 1000);
  const data = [];
  for (const provider of registry.list()) {
    const models = await listProviderModels(provider);
    for (const id of models) {
      data.push({ id, object: 'model', created, owned_by: provider.name });
    }
  }
  return { object: 'list', data };
}

async function completeWithProvider(
  request,
  response,
  registry,
  { validate, buildResponse, createId }
) {
  let body;
  try {
    body = await parseJsonBody(request);
  } catch (error) {
    sendError(response, 400, `Malformed JSON body: ${error.message}`);
    return;
  }

  let chatRequest;
  try {
    chatRequest = validate(body);
  } catch (error) {
    sendError(response, 400, error.message);
    return;
  }

  const provider = await resolveModelProvider(registry, chatRequest.model);
  if (!provider) {
    sendError(
      response,
      400,
      `Unknown model: ${chatRequest.model}`,
      'model_not_found'
    );
    return;
  }

  let result;
  try {
    result = await provider.chatCompletion(chatRequest);
  } catch (error) {
    sendError(
      response,
      502,
      `Provider "${provider.name}" failed: ${error.message}`,
      'api_error'
    );
    return;
  }

  sendJson(
    response,
    200,
    buildResponse({
      id: createId(),
      model: chatRequest.model,
      created: Math.floor(Date.now() / 1000),
      content: result.content,
      finishReason: result.finishReason,
      usage: result.usage,
    })
  );
}

function handleChatCompletion(request, response, registry) {
  return completeWithProvider(request, response, registry, {
    validate: validateChatRequest,
    buildResponse: buildChatCompletionResponse,
    createId: createCompletionId,
  });
}

function handleResponses(request, response, registry) {
  return completeWithProvider(request, response, registry, {
    validate: validateResponsesRequest,
    buildResponse: buildResponsesResponse,
    createId: createResponseId,
  });
}

async function routeRequest(request, response, registry) {
  const path = request.url.split('?')[0];
  if (request.method === 'GET' && path === '/v1/models') {
    sendJson(response, 200, await listModelsPayload(registry));
    return;
  }
  if (request.method === 'POST' && path === '/v1/chat/completions') {
    await handleChatCompletion(request, response, registry);
    return;
  }
  if (request.method === 'POST' && path === '/v1/responses') {
    await handleResponses(request, response, registry);
    return;
  }
  sendError(
    response,
    404,
    `Unsupported route: ${request.method} ${path}`,
    'invalid_request_error'
  );
}

/**
 * Create the API server without starting it.
 *
 * @param {object} options
 * @param {object} options.registry - Registry created by createProviderRegistry
 * @returns {{ server: object, close: () => Promise<void> }} Server handle whose
 *   close() shuts down and destroys lingering connections
 */
export function createApiServer({ registry } = {}) {
  if (!registry || typeof registry.list !== 'function') {
    throw new TypeError('registry is required');
  }

  const sockets = new Set();
  const server = createServer((request, response) => {
    response.on('error', () => {});
    routeRequest(request, response, registry).catch((error) => {
      if (!response.headersSent) {
        sendError(
          response,
          500,
          `Internal server error: ${error.message}`,
          'api_error'
        );
      }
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
 * @param {object} options
 * @param {object} options.registry - Registry created by createProviderRegistry
 * @param {number} [options.port] - Port to bind (0 picks a free ephemeral port)
 * @param {string} [options.host] - Hostname to bind (default: 127.0.0.1)
 * @returns {Promise<object>} Handle with server, close(), port, and baseUrl
 */
export async function startServer({
  registry,
  port = 3000,
  host = '127.0.0.1',
} = {}) {
  const { server, close } = createApiServer({ registry });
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
