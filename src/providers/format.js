/**
 * Format helpers shared by providers.
 *
 * OpenAI clients send message content as a string or as an array of content
 * parts; native providers (Anthropic, Gemini) use their own block formats. The
 * helpers here convert between those shapes without leaking provider-specific
 * details into the HTTP server.
 */

/**
 * Extract the text from OpenAI message content (string or content parts).
 *
 * @param {unknown} content - String or array of content parts
 * @returns {string} Concatenated text
 */
export function contentToText(content) {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .map((part) => {
      if (typeof part === 'string') {
        return part;
      }
      if (part && typeof part === 'object' && typeof part.text === 'string') {
        return part.text;
      }
      return '';
    })
    .join('');
}

/**
 * Whether a content part carries an image.
 *
 * @param {unknown} part - OpenAI content part
 * @returns {boolean} True for image parts
 */
export function isImagePart(part) {
  return Boolean(
    part &&
    typeof part === 'object' &&
    (part.type === 'image_url' || part.type === 'image')
  );
}

/**
 * Extract the image URL from an OpenAI image part.
 *
 * @param {object} part - OpenAI image content part
 * @returns {string|undefined} Image URL or data URL
 */
export function imageUrlFromPart(part) {
  const value = part.image_url;
  if (typeof value === 'string') {
    return value;
  }
  if (value && typeof value === 'object' && typeof value.url === 'string') {
    return value.url;
  }
  if (typeof part.url === 'string') {
    return part.url;
  }
  return undefined;
}

/**
 * Parse a `data:` URL into media type and base64 payload.
 *
 * @param {string} url - Data URL
 * @returns {{ mediaType: string, data: string }|null} Parsed payload or null
 */
export function parseDataUrl(url) {
  if (typeof url !== 'string' || !url.startsWith('data:')) {
    return null;
  }
  const comma = url.indexOf(',');
  if (comma < 0) {
    return null;
  }
  const header = url.slice(5, comma);
  const data = url.slice(comma + 1);
  const parts = header.split(';');
  const mediaType = parts[0] || 'application/octet-stream';
  const isBase64 = parts.includes('base64');
  if (!isBase64) {
    return { mediaType, data: decodeURIComponent(data) };
  }
  return { mediaType, data };
}

const FINISH_REASON_MAP = {
  length: 'length',
  max_tokens: 'length',
  MAX_TOKENS: 'length',
  tool_calls: 'tool_calls',
  tool_use: 'tool_calls',
  function_call: 'tool_calls',
  content_filter: 'content_filter',
  SAFETY: 'content_filter',
  RECITATION: 'content_filter',
  BLOCKLIST: 'content_filter',
  PROHIBITED_CONTENT: 'content_filter',
  SPII: 'content_filter',
  stop: 'stop',
  end_turn: 'stop',
  stop_sequence: 'stop',
  STOP: 'stop',
};

/**
 * Map a provider finish reason to the OpenAI vocabulary.
 *
 * @param {string|undefined} reason - Provider finish reason
 * @returns {string} OpenAI finish_reason
 */
export function mapFinishReason(reason) {
  return FINISH_REASON_MAP[reason] ?? 'stop';
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null);
}

/**
 * Normalize token usage into the OpenAI shape.
 *
 * @param {object} [usage] - Provider usage object
 * @returns {{ prompt_tokens: number, completion_tokens: number, total_tokens: number }|undefined} Normalized usage
 */
export function normalizeUsage(usage) {
  if (!usage || typeof usage !== 'object') {
    return undefined;
  }
  const prompt = Number(
    firstDefined(
      usage.prompt_tokens,
      usage.input_tokens,
      usage.promptTokenCount,
      usage.prompt_token_count,
      0
    )
  );
  const completion = Number(
    firstDefined(
      usage.completion_tokens,
      usage.output_tokens,
      usage.candidatesTokenCount,
      usage.candidates_token_count,
      0
    )
  );
  const total = Number(
    firstDefined(
      usage.total_tokens,
      usage.totalTokenCount,
      usage.total_token_count,
      prompt + completion
    )
  );
  return {
    prompt_tokens: Number.isFinite(prompt) ? prompt : 0,
    completion_tokens: Number.isFinite(completion) ? completion : 0,
    total_tokens: Number.isFinite(total) ? total : 0,
  };
}

/**
 * Normalize an OpenAI tool call list into the canonical shape.
 *
 * @param {unknown} toolCalls - Tool calls from a provider
 * @returns {Array<object>} Canonical tool calls
 */
export function normalizeToolCalls(toolCalls) {
  if (!Array.isArray(toolCalls)) {
    return [];
  }
  const normalized = [];
  for (const [index, call] of toolCalls.entries()) {
    if (!call || typeof call !== 'object') {
      continue;
    }
    const fn = call.function ?? {};
    const name = typeof fn.name === 'string' ? fn.name : call.name;
    if (typeof name !== 'string' || name === '') {
      continue;
    }
    const args =
      typeof fn.arguments === 'string'
        ? fn.arguments
        : JSON.stringify(fn.arguments ?? call.arguments ?? {});
    normalized.push({
      id: typeof call.id === 'string' ? call.id : `call_${index}`,
      type: 'function',
      function: { name, arguments: args },
    });
  }
  return normalized;
}

/**
 * Parse JSON arguments without throwing.
 *
 * @param {string|object} args - Tool arguments
 * @returns {object} Parsed object, or an empty object
 */
export function parseToolArguments(args) {
  if (args && typeof args === 'object') {
    return args;
  }
  if (typeof args !== 'string' || args.trim() === '') {
    return {};
  }
  try {
    return JSON.parse(args);
  } catch {
    return {};
  }
}

/**
 * Build the assistant message for a non-streaming OpenAI response.
 *
 * @param {object} result - Normalized provider result
 * @returns {object} OpenAI `message` object
 */
export function buildAssistantMessage(result) {
  const message = { role: 'assistant', content: result.content ?? '' };
  if (Array.isArray(result.toolCalls) && result.toolCalls.length > 0) {
    message.tool_calls = result.toolCalls;
    if (message.content === '') {
      message.content = null;
    }
  }
  if (typeof result.reasoning === 'string' && result.reasoning !== '') {
    message.reasoning_content = result.reasoning;
  }
  return message;
}
