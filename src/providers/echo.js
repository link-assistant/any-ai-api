/**
 * Deterministic echo provider for offline development and tests. Replies with
 * the last message's content so OpenAI-compatible clients can round-trip
 * without any network access. It also serves deterministic embeddings, which
 * keeps RAG examples testable without a model.
 */

import { contentToText } from './format.js';
import { singleChunkStream } from '../streaming.js';

function estimateTokens(text) {
  return Math.ceil(text.length / 4);
}

function hashText(text) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function embedText(text, dimensions) {
  const seed = hashText(text);
  return Array.from({ length: dimensions }, (_, index) => {
    const value = Math.sin(seed + index * 2654435761);
    return Number(value.toFixed(6));
  });
}

/**
 * Create the echo provider.
 *
 * @param {object} [options]
 * @param {string[]} [options.models] - Model identifiers to serve (default: `['echo']`)
 * @param {number} [options.embeddingDimensions] - Embedding size (default: 8)
 * @returns {object} Provider that echoes the last message back
 */
export function createEchoProvider({
  models = ['echo'],
  embeddingDimensions = 8,
} = {}) {
  const chatCompletion = ({ messages }) => {
    const last = messages[messages.length - 1];
    const content = contentToText(last.content);
    const promptTokens = messages.reduce(
      (total, message) =>
        total + estimateTokens(contentToText(message.content)),
      0
    );
    const completionTokens = estimateTokens(content);
    return {
      content,
      finishReason: 'stop',
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
      },
    };
  };

  const embeddings = ({ input, dimensions }) => {
    const inputs = Array.isArray(input) ? input : [input];
    const size = dimensions ?? embeddingDimensions;
    const data = inputs.map((entry, index) => ({
      object: 'embedding',
      index,
      embedding: embedText(contentToText(entry), size),
    }));
    const promptTokens = inputs.reduce(
      (total, entry) => total + estimateTokens(contentToText(entry)),
      0
    );
    return {
      object: 'list',
      data,
      model: 'echo',
      usage: { prompt_tokens: promptTokens, total_tokens: promptTokens },
    };
  };

  return {
    name: 'echo',
    models,
    chatCompletion,
    chatCompletionStream: (request) =>
      singleChunkStream(chatCompletion(request)),
    embeddings,
  };
}
