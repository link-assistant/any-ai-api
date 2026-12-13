import { describe, it, expect } from 'test-anywhere';

import {
  buildResponsesResponse,
  createResponseId,
  validateResponsesRequest,
} from '../src/responses.js';

describe('validateResponsesRequest', () => {
  it('normalizes a string input into a single user message', () => {
    const request = validateResponsesRequest({ model: 'echo', input: 'hi' });
    expect(request.model).toBe('echo');
    expect(request.messages).toEqual([{ role: 'user', content: 'hi' }]);
  });

  it('prepends instructions as a system message', () => {
    const request = validateResponsesRequest({
      model: 'echo',
      instructions: 'Be brief.',
      input: 'hi',
    });
    expect(request.messages).toEqual([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'hi' },
    ]);
  });

  it('accepts an array of input items with explicit roles', () => {
    const request = validateResponsesRequest({
      model: 'echo',
      input: [
        { role: 'system', content: 'You are helpful.' },
        { role: 'user', content: 'Hello' },
      ],
    });
    expect(request.messages).toEqual([
      { role: 'system', content: 'You are helpful.' },
      { role: 'user', content: 'Hello' },
    ]);
  });

  it('joins content parts that carry text', () => {
    const request = validateResponsesRequest({
      model: 'echo',
      input: [
        {
          role: 'user',
          content: [
            { type: 'input_text', text: 'Hello ' },
            { type: 'input_text', text: 'world' },
          ],
        },
      ],
    });
    expect(request.messages).toEqual([
      { role: 'user', content: 'Hello world' },
    ]);
  });

  it('defaults the role to user when omitted', () => {
    const request = validateResponsesRequest({
      model: 'echo',
      input: [{ content: 'no role given' }],
    });
    expect(request.messages).toEqual([
      { role: 'user', content: 'no role given' },
    ]);
  });

  it('maps max_output_tokens, temperature, and top_p', () => {
    const request = validateResponsesRequest({
      model: 'echo',
      input: 'hi',
      max_output_tokens: 64,
      temperature: 0.5,
      top_p: 0.9,
    });
    expect(request.maxTokens).toBe(64);
    expect(request.temperature).toBe(0.5);
    expect(request.topP).toBe(0.9);
  });

  it('rejects a missing or empty model', () => {
    expect(() => validateResponsesRequest({ input: 'hi' })).toThrow();
    expect(() =>
      validateResponsesRequest({ model: '  ', input: 'hi' })
    ).toThrow();
  });

  it('rejects a missing or empty input', () => {
    expect(() => validateResponsesRequest({ model: 'echo' })).toThrow();
    expect(() =>
      validateResponsesRequest({ model: 'echo', input: '' })
    ).toThrow();
    expect(() =>
      validateResponsesRequest({ model: 'echo', input: [] })
    ).toThrow();
  });

  it('rejects an input that is neither a string nor an array', () => {
    expect(() =>
      validateResponsesRequest({ model: 'echo', input: 42 })
    ).toThrow();
  });

  it('rejects an unknown role in an input item', () => {
    expect(() =>
      validateResponsesRequest({
        model: 'echo',
        input: [{ role: 'oracle', content: 'hi' }],
      })
    ).toThrow();
  });

  it('rejects an input item without content', () => {
    expect(() =>
      validateResponsesRequest({ model: 'echo', input: [{ role: 'user' }] })
    ).toThrow();
  });

  it('rejects a non-positive max_output_tokens', () => {
    expect(() =>
      validateResponsesRequest({
        model: 'echo',
        input: 'hi',
        max_output_tokens: 0,
      })
    ).toThrow();
  });
});

describe('buildResponsesResponse', () => {
  it('shapes the assistant output in the OpenAI response format', () => {
    const payload = buildResponsesResponse({
      id: 'resp_1',
      model: 'echo',
      created: 100,
      content: 'hello',
      finishReason: 'stop',
      usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
    });
    expect(payload.object).toBe('response');
    expect(payload.id).toBe('resp_1');
    expect(payload.created_at).toBe(100);
    expect(payload.status).toBe('completed');
    expect(payload.model).toBe('echo');
    expect(payload.output.length).toBe(1);
    expect(payload.output[0].type).toBe('message');
    expect(payload.output[0].role).toBe('assistant');
    expect(payload.output[0].content).toEqual([
      { type: 'output_text', text: 'hello', annotations: [] },
    ]);
    expect(payload.usage).toEqual({
      input_tokens: 2,
      output_tokens: 1,
      total_tokens: 3,
    });
  });

  it('marks the response incomplete when the finish reason is length', () => {
    const payload = buildResponsesResponse({
      id: 'resp_2',
      model: 'echo',
      created: 100,
      content: 'truncated',
      finishReason: 'length',
    });
    expect(payload.status).toBe('incomplete');
    expect(payload.incomplete_details).toEqual({ reason: 'max_output_tokens' });
    expect(payload.usage).toBe(undefined);
  });
});

describe('createResponseId', () => {
  it('produces a resp_ prefixed identifier', () => {
    expect(createResponseId().startsWith('resp_')).toBe(true);
  });
});
