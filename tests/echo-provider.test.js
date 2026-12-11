import { describe, it, expect } from 'test-anywhere';

import { createEchoProvider } from '../src/index.js';

describe('echo provider', () => {
  it('serves the default echo model', () => {
    const provider = createEchoProvider();
    expect(provider.name).toBe('echo');
    expect(provider.models).toEqual(['echo']);
  });

  it('serves a custom model list', () => {
    const provider = createEchoProvider({ models: ['echo', 'echo-large'] });
    expect(provider.models).toEqual(['echo', 'echo-large']);
  });

  it('replies with the content of the last message', async () => {
    const provider = createEchoProvider();
    const result = await provider.chatCompletion({
      model: 'echo',
      messages: [
        { role: 'system', content: 'You are helpful.' },
        { role: 'user', content: 'Hello there' },
      ],
    });
    expect(result.content).toBe('Hello there');
    expect(result.finishReason).toBe('stop');
  });

  it('reports deterministic token estimates', async () => {
    const provider = createEchoProvider();
    const result = await provider.chatCompletion({
      model: 'echo',
      messages: [{ role: 'user', content: 'Hello there' }],
    });
    // 'Hello there' is 11 characters: ceil(11/4) = 3 tokens per estimate.
    expect(result.usage).toEqual({
      prompt_tokens: 3,
      completion_tokens: 3,
      total_tokens: 6,
    });
  });
});
