/**
 * Deterministic echo provider for offline development and tests. Replies with
 * the last message's content so OpenAI-compatible clients can round-trip
 * without any network access.
 */

function estimateTokens(text) {
  return Math.ceil(text.length / 4);
}

/**
 * Create the echo provider.
 *
 * @param {object} [options]
 * @param {string[]} [options.models] - Model identifiers to serve (default: `['echo']`)
 * @returns {object} Provider that echoes the last message back
 */
export function createEchoProvider({ models = ['echo'] } = {}) {
  return {
    name: 'echo',
    models,
    chatCompletion({ messages }) {
      const last = messages[messages.length - 1];
      const content = last.content;
      const promptTokens = messages.reduce(
        (total, message) => total + estimateTokens(message.content),
        0
      );
      const completionTokens = estimateTokens(content);
      return Promise.resolve({
        content,
        finishReason: 'stop',
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: promptTokens + completionTokens,
        },
      });
    },
  };
}
