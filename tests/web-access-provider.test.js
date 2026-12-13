import { describe, it, expect } from 'test-anywhere';

import { createWebAccessProvider } from '../src/index.js';

describe('createWebAccessProvider', () => {
  it('requires a non-empty name', () => {
    expect(() => createWebAccessProvider({ ask: async () => 'x' })).toThrow();
    expect(() =>
      createWebAccessProvider({ name: '', ask: async () => 'x' })
    ).toThrow();
  });

  it('requires an ask function', () => {
    expect(() => createWebAccessProvider({ name: 'web' })).toThrow();
    expect(() =>
      createWebAccessProvider({ name: 'web', ask: 'not-a-function' })
    ).toThrow();
  });

  it('defaults the model list to the provider name', () => {
    const provider = createWebAccessProvider({
      name: 'deepseek-web',
      ask: async () => 'hi',
    });
    expect(provider.name).toBe('deepseek-web');
    expect(provider.models).toEqual(['deepseek-web']);
  });

  it('uses an explicit model list when provided', () => {
    const provider = createWebAccessProvider({
      name: 'web',
      models: ['a', 'b'],
      ask: async () => 'hi',
    });
    expect(provider.models).toEqual(['a', 'b']);
  });

  it('joins message contents into a single prompt', async () => {
    const prompts = [];
    const provider = createWebAccessProvider({
      name: 'web',
      ask: async (prompt) => {
        prompts.push(prompt);
        return 'answer';
      },
    });
    await provider.chatCompletion({
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: 'Hello' },
        { role: 'assistant', content: 'Hi there' },
        { role: 'user', content: 'How are you?' },
      ],
    });
    expect(prompts).toEqual(['Be brief.\n\nHello\n\nHi there\n\nHow are you?']);
  });

  it('skips empty message contents', async () => {
    const prompts = [];
    const provider = createWebAccessProvider({
      name: 'web',
      ask: async (prompt) => {
        prompts.push(prompt);
        return 'answer';
      },
    });
    await provider.chatCompletion({
      messages: [
        { role: 'user', content: '  ' },
        { role: 'user', content: 'Real question' },
      ],
    });
    expect(prompts).toEqual(['Real question']);
  });

  it('throws when every message is empty', async () => {
    const provider = createWebAccessProvider({
      name: 'web',
      ask: async () => 'answer',
    });
    let message = '';
    try {
      await provider.chatCompletion({
        messages: [{ role: 'user', content: '' }],
      });
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain('empty prompt');
  });

  it('labels the empty-prompt error with sourceLabel', async () => {
    const provider = createWebAccessProvider({
      name: 'agent-claude',
      ask: async () => 'x',
      sourceLabel: 'agent',
    });
    let message = '';
    try {
      await provider.chatCompletion({
        messages: [{ role: 'user', content: '' }],
      });
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain('agent provider received an empty prompt');
  });
});

describe('createWebAccessProvider result normalization', () => {
  it('normalizes a string ask result', async () => {
    const provider = createWebAccessProvider({
      name: 'web',
      ask: async () => 'plain answer',
    });
    const result = await provider.chatCompletion({
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(result).toEqual({ content: 'plain answer', finishReason: 'stop' });
  });

  it('passes through a structured ask result', async () => {
    const provider = createWebAccessProvider({
      name: 'web',
      ask: async () => ({
        content: 'structured',
        finishReason: 'length',
        usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
      }),
    });
    const result = await provider.chatCompletion({
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(result.content).toBe('structured');
    expect(result.finishReason).toBe('length');
    expect(result.usage.total_tokens).toBe(3);
  });

  it('rejects an ask result that is neither a string nor an object', async () => {
    const provider = createWebAccessProvider({
      name: 'web',
      ask: async () => 42,
    });
    let message = '';
    try {
      await provider.chatCompletion({
        messages: [{ role: 'user', content: 'hi' }],
      });
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain('ask must resolve');
  });

  it('propagates an ask failure', async () => {
    const provider = createWebAccessProvider({
      name: 'web',
      ask: async () => {
        throw new Error('page not ready');
      },
    });
    let message = '';
    try {
      await provider.chatCompletion({
        messages: [{ role: 'user', content: 'hi' }],
      });
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain('page not ready');
  });
});
