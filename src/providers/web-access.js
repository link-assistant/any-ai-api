/**
 * Web-access provider: serves chat completions by driving a web AI page
 * through an injected `ask` function. The `ask` function is where the actual
 * browser automation lives (typically a browser-commander session, see
 * `browser-commander-session.js`); this module only normalizes the request
 * messages into a single prompt and shapes the provider result, so the
 * OpenAI-compatible surface works without any browser dependency here.
 *
 * Terms-of-service notice: driving a provider's website without permission
 * can violate its terms of service and fair-use limits. Point this provider
 * only at sites you are allowed to automate, keep request volumes low, and
 * prefer official API access whenever a key or free tier is available.
 */

import { contentToText } from './format.js';
import { singleChunkStream } from '../streaming.js';

function composePrompt(messages) {
  const parts = [];
  for (const message of messages) {
    const content = contentToText(message.content).trim();
    if (content !== '') {
      parts.push(content);
    }
  }
  return parts.join('\n\n');
}

function normalizeAskResult(result) {
  if (typeof result === 'string') {
    return { content: result, finishReason: 'stop' };
  }
  if (
    result &&
    typeof result === 'object' &&
    typeof result.content === 'string'
  ) {
    return {
      content: result.content,
      finishReason: result.finishReason ?? 'stop',
      usage: result.usage,
    };
  }
  throw new TypeError('ask must resolve to a string or { content, ... }');
}

/**
 * Create a provider that answers chat completions through a web page.
 *
 * @param {object} options
 * @param {string} options.name - Provider name (also the default model id)
 * @param {string[]} [options.models] - Model identifiers to serve
 * @param {(prompt: string) => Promise<string | { content: string, finishReason?: string, usage?: object }>} options.ask - Function that sends `prompt` to the web page and returns the assistant reply
 * @param {string} [options.sourceLabel] - Label used in the empty-prompt error (default 'web-access'); composed sessions such as the agent provider set their own
 * @returns {object} Provider that fulfills chat completions via `ask`
 */
export function createWebAccessProvider({
  name,
  models,
  ask,
  sourceLabel = 'web-access',
}) {
  if (typeof name !== 'string' || name === '') {
    throw new TypeError('name must be a non-empty string');
  }
  if (typeof ask !== 'function') {
    throw new TypeError('ask must be a function');
  }

  const modelList =
    Array.isArray(models) && models.length > 0 ? [...models] : [name];

  const chatCompletion = async ({ messages }) => {
    const prompt = composePrompt(messages);
    if (prompt === '') {
      throw new Error(`${sourceLabel} provider received an empty prompt`);
    }
    return normalizeAskResult(await ask(prompt));
  };

  const chatCompletionStream = async function* chatCompletionStream(request) {
    yield* singleChunkStream(await chatCompletion(request));
  };

  return {
    name,
    models: modelList,
    chatCompletion,
    chatCompletionStream,
  };
}
