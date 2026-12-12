/**
 * Provider for any upstream that speaks the OpenAI chat completions protocol:
 * OpenAI itself, DeepSeek, and other compatible gateways or local servers.
 *
 * Terms-of-service notice: point this provider only at endpoints you are
 * allowed to use. Automating a provider's website without permission can
 * violate its terms of service; prefer official API access.
 */

const MAX_ERROR_BODY_CHARS = 500;

function truncate(text) {
  return text.length > MAX_ERROR_BODY_CHARS
    ? `${text.slice(0, MAX_ERROR_BODY_CHARS)}...`
    : text;
}

function normalizeUsage(usage) {
  if (!usage) {
    return undefined;
  }
  return {
    prompt_tokens: usage.prompt_tokens ?? 0,
    completion_tokens: usage.completion_tokens ?? 0,
    total_tokens: usage.total_tokens ?? 0,
  };
}

function toChatResult(payload) {
  const choice = Array.isArray(payload.choices)
    ? payload.choices[0]
    : undefined;
  if (!choice) {
    throw new Error('Upstream response contained no choices');
  }
  return {
    content: choice.message?.content ?? '',
    finishReason: choice.finish_reason ?? 'stop',
    usage: normalizeUsage(payload.usage),
  };
}

/**
 * Create a provider backed by an OpenAI-compatible HTTP endpoint.
 *
 * @param {object} options
 * @param {string} options.baseUrl - Endpoint root, e.g. `https://api.openai.com/v1`
 * @param {string} [options.apiKey] - Bearer token sent as the Authorization header
 * @param {Record<string, string>} [options.headers] - Extra request headers
 * @param {string[]} [options.models] - Static model list; when omitted, models
 *   are discovered from the upstream `GET /models` endpoint
 * @param {typeof fetch} [options.fetch] - fetch implementation (testing seam)
 * @returns {object} Provider that proxies chat completions upstream
 */
export function createOpenAiCompatibleProvider({
  baseUrl,
  apiKey,
  headers = {},
  models,
  fetch: fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof baseUrl !== 'string' || baseUrl === '') {
    throw new TypeError('baseUrl is required');
  }
  let root = baseUrl;
  while (root.endsWith('/')) {
    root = root.slice(0, -1);
  }

  const request = async (path, init) => {
    const response = await fetchImpl(`${root}${path}`, {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        ...headers,
      },
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(
        `Upstream request failed (${response.status}): ${truncate(text)}`
      );
    }
    return JSON.parse(text);
  };

  const listModels = async () => {
    const payload = await request('/models', { method: 'GET' });
    const data = Array.isArray(payload.data) ? payload.data : [];
    return data
      .map((model) => model.id)
      .filter((id) => typeof id === 'string' && id !== '');
  };

  const chatCompletion = async ({
    model,
    messages,
    temperature,
    topP,
    maxTokens,
  }) => {
    const body = { model, messages };
    if (temperature !== undefined) {
      body.temperature = temperature;
    }
    if (topP !== undefined) {
      body.top_p = topP;
    }
    if (maxTokens !== undefined) {
      body.max_tokens = maxTokens;
    }
    const payload = await request('/chat/completions', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    return toChatResult(payload);
  };

  const provider = {
    name: 'openai-compatible',
    chatCompletion,
  };
  if (Array.isArray(models)) {
    provider.models = models;
  } else {
    provider.listModels = listModels;
  }
  return provider;
}
