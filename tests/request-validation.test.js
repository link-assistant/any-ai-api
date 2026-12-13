import { describe, it, expect } from 'test-anywhere';

import {
  ChatRequestError,
  buildChatCompletionResponse,
  buildErrorResponse,
  validateChatRequest,
} from '../src/chat-completion.js';
import {
  buildResponsesResponse,
  outputText,
  validateResponsesRequest,
} from '../src/responses.js';
import {
  buildEmbeddingsResponse,
  validateEmbeddingsRequest,
} from '../src/embeddings.js';

function errorOf(run) {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

function richChatRequest() {
  return {
    model: 'model-1',
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Describe' },
          { type: 'image_url', image_url: { url: 'https://img.test/a.png' } },
        ],
      },
    ],
    temperature: 0.4,
    top_p: 0.9,
    top_k: 40,
    presence_penalty: 0.1,
    frequency_penalty: 0.2,
    max_completion_tokens: 128,
    max_tokens: 64,
    stop: ['END'],
    seed: 42,
    n: 1,
    user: 'user-1',
    reasoning_effort: 'medium',
    parallel_tool_calls: true,
    logprobs: true,
    top_logprobs: 2,
    tools: [
      {
        type: 'function',
        function: {
          name: 'lookup',
          description: 'Look up',
          parameters: { type: 'object' },
          strict: true,
        },
      },
    ],
    tool_choice: { type: 'function', function: { name: 'lookup' } },
    response_format: { type: 'json_object' },
    stream: true,
    stream_options: { include_usage: true },
  };
}

describe('validateChatRequest', () => {
  it('normalizes sampling options and stream flags', () => {
    const request = validateChatRequest(richChatRequest());

    expect(request.maxTokens).toBe(128);
    expect(request.stream).toBe(true);
    expect(request.streamIncludeUsage).toBe(true);
    expect(request.temperature).toBe(0.4);
    expect(request.topP).toBe(0.9);
    expect(request.topK).toBe(40);
    expect(request.presencePenalty).toBe(0.1);
    expect(request.frequencyPenalty).toBe(0.2);
    expect(request.seed).toBe(42);
    expect(request.n).toBe(1);
    expect(request.topLogprobs).toBe(2);
    expect(request.stop).toEqual(['END']);
    expect(request.reasoningEffort).toBe('medium');
    expect(request.parallelToolCalls).toBe(true);
    expect(request.responseFormat).toEqual({ type: 'json_object' });
  });

  it('normalizes tools and multimodal content', () => {
    const request = validateChatRequest(richChatRequest());

    expect(request.tools[0].function.strict).toBe(true);
    expect(request.toolChoice).toEqual({
      type: 'function',
      function: { name: 'lookup' },
    });
    expect(request.messages[0].content[1]).toEqual({
      type: 'image_url',
      image_url: { url: 'https://img.test/a.png' },
    });
  });

  it('accepts assistant tool calls with null content', () => {
    const request = validateChatRequest({
      model: 'm',
      messages: [
        { role: 'user', content: 'hi' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'call-1',
              type: 'function',
              function: { name: 'f', arguments: '{"a":1}' },
            },
          ],
        },
        { role: 'tool', tool_call_id: 'call-1', content: '{"ok":true}' },
      ],
    });
    expect(request.messages[1].content).toBe(null);
    expect(request.messages[1].tool_calls[0].id).toBe('call-1');
  });

  it('rejects malformed requests', () => {
    const cases = [
      [null, /JSON object/],
      [{ messages: [] }, /model/],
      [{ model: 'm' }, /messages/],
      [{ model: 'm', messages: [] }, /messages/],
      [{ model: 'm', messages: [{ role: 'nope', content: 'x' }] }, /role/],
      [{ model: 'm', messages: [{ role: 'user', content: 1 }] }, /content/],
      [
        {
          model: 'm',
          messages: [{ role: 'user', content: [{ type: 'text', text: 1 }] }],
        },
        /text/,
      ],
      [
        {
          model: 'm',
          messages: [{ role: 'user', content: [{ type: 'image_url' }] }],
        },
        /image_url/,
      ],
      [
        {
          model: 'm',
          messages: [{ role: 'user', content: 'x' }],
          temperature: 'hot',
        },
        /temperature/,
      ],
      [
        {
          model: 'm',
          messages: [{ role: 'user', content: 'x' }],
          max_tokens: 0,
        },
        /max_tokens/,
      ],
      [
        { model: 'm', messages: [{ role: 'user', content: 'x' }], seed: 1.5 },
        /seed/,
      ],
      [
        { model: 'm', messages: [{ role: 'user', content: 'x' }], stop: [1] },
        /stop/,
      ],
      [
        { model: 'm', messages: [{ role: 'user', content: 'x' }], tools: {} },
        /tools/,
      ],
      [
        {
          model: 'm',
          messages: [{ role: 'user', content: 'x' }],
          tools: [{ type: 'function', function: {} }],
        },
        /tools\[0\]\.function/,
      ],
      [
        {
          model: 'm',
          messages: [{ role: 'user', content: 'x' }],
          tool_choice: 'always',
        },
        /tool_choice/,
      ],
      [
        {
          model: 'm',
          messages: [{ role: 'user', content: 'x' }],
          response_format: {},
        },
        /response_format/,
      ],
      [
        {
          model: 'm',
          messages: [{ role: 'user', content: 'x' }],
          stream_options: 'yes',
          stream: true,
        },
        /stream_options/,
      ],
    ];
    for (const [body, pattern] of cases) {
      const error = errorOf(() => validateChatRequest(body));
      expect(error instanceof ChatRequestError).toBe(true);
      expect(error.message).toMatch(pattern);
    }
  });
});

describe('validateResponsesRequest', () => {
  it('converts string input and instructions', () => {
    const request = validateResponsesRequest({
      model: 'm',
      instructions: 'Be brief.',
      input: 'hello',
      max_output_tokens: 32,
      temperature: 0.1,
      top_p: 0.8,
      tools: [{ type: 'function', name: 'f', parameters: { type: 'object' } }],
      tool_choice: { type: 'function', name: 'f' },
      parallel_tool_calls: false,
      text: { format: { type: 'json_object' } },
      user: 'u',
      reasoning: { effort: 'low' },
      stream: true,
    });
    expect(request.messages).toEqual([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'hello' },
    ]);
    expect(request.maxTokens).toBe(32);
    expect(request.temperature).toBe(0.1);
    expect(request.topP).toBe(0.8);
    expect(request.tools[0].function.name).toBe('f');
    expect(request.toolChoice).toEqual({
      type: 'function',
      function: { name: 'f' },
    });
    expect(request.parallelToolCalls).toBe(false);
    expect(request.responseFormat).toEqual({ type: 'json_object' });
    expect(request.user).toBe('u');
    expect(request.reasoningEffort).toBe('low');
    expect(request.stream).toBe(true);
  });

  it('converts function call items into assistant tool calls', () => {
    const request = validateResponsesRequest({
      model: 'm',
      input: [
        { role: 'user', content: 'question' },
        { type: 'function_call', call_id: 'c1', name: 'f', arguments: '{}' },
        { type: 'function_call_output', call_id: 'c1', output: 'result' },
      ],
    });
    expect(request.messages[1]).toEqual({
      role: 'assistant',
      content: null,
      tool_calls: [
        {
          id: 'c1',
          type: 'function',
          function: { name: 'f', arguments: '{}' },
        },
      ],
    });
    expect(request.messages[2]).toEqual({
      role: 'tool',
      tool_call_id: 'c1',
      content: 'result',
    });
  });

  it('rejects malformed responses requests', () => {
    const cases = [
      [null, /JSON object/],
      [{ input: 'x' }, /model/],
      [{ model: 'm', input: '' }, /empty/],
      [{ model: 'm', input: [] }, /empty/],
      [{ model: 'm', input: 42 }, /string or an array/],
      [{ model: 'm', input: [null] }, /object/],
      [{ model: 'm', input: 'x', max_output_tokens: -1 }, /positive/],
      [{ model: 'm', input: 'x', instructions: 5 }, /instructions/],
      [
        { model: 'm', input: [{ type: 'function_call', name: 'f' }] },
        /function_call_output|call_id|string/,
      ],
    ];
    for (const [body, pattern] of cases) {
      const error = errorOf(() => validateResponsesRequest(body));
      expect(error instanceof ChatRequestError).toBe(true);
      expect(error.message).toMatch(pattern);
    }
  });

  it('builds and reads output text', () => {
    const response = buildResponsesResponse({
      id: 'resp_1',
      model: 'm',
      created: 1,
      content: 'Hello',
      finishReason: 'stop',
      usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 },
    });
    expect(response.status).toBe('completed');
    expect(response.output[0].content[0].text).toBe('Hello');
    expect(outputText(response)).toBe('Hello');
  });

  it('adds function calls and a length reason', () => {
    const response = buildResponsesResponse({
      id: 'resp_1',
      model: 'm',
      created: 1,
      content: '',
      finishReason: 'length',
      toolCalls: [
        {
          id: 'c1',
          type: 'function',
          function: { name: 'f', arguments: '{}' },
        },
      ],
    });
    expect(response.status).toBe('incomplete');
    expect(response.incomplete_details).toEqual({
      reason: 'max_output_tokens',
    });
    expect(response.output.length).toBe(1);
    expect(response.output[0].type).toBe('function_call');
  });
});

describe('validateEmbeddingsRequest', () => {
  it('accepts strings, batches, and token arrays', () => {
    expect(validateEmbeddingsRequest({ model: 'e', input: 'hello' })).toEqual({
      model: 'e',
      input: 'hello',
    });
    expect(
      validateEmbeddingsRequest({ model: 'e', input: ['a', 'b'] }).input
    ).toEqual(['a', 'b']);
    expect(
      validateEmbeddingsRequest({ model: 'e', input: [[1, 2, 3]] }).input
    ).toEqual([[1, 2, 3]]);
    expect(
      validateEmbeddingsRequest({
        model: 'e',
        input: 'x',
        encoding_format: 'base64',
        dimensions: 4,
        user: 'u',
      })
    ).toEqual({
      model: 'e',
      input: 'x',
      encodingFormat: 'base64',
      dimensions: 4,
      user: 'u',
    });
  });

  it('rejects malformed embeddings requests', () => {
    const cases = [
      [null, /JSON object/],
      [{ input: 'x' }, /model/],
      [{ model: 'e' }, /input/],
      [{ model: 'e', input: '' }, /empty/],
      [{ model: 'e', input: [] }, /non-empty/],
      [{ model: 'e', input: [1] }, /input/],
      [{ model: 'e', input: 'x', encoding_format: 'hex' }, /encoding_format/],
      [{ model: 'e', input: 'x', dimensions: 0 }, /dimensions/],
    ];
    for (const [body, pattern] of cases) {
      const error = errorOf(() => validateEmbeddingsRequest(body));
      expect(error instanceof ChatRequestError).toBe(true);
      expect(error.message).toMatch(pattern);
    }
  });

  it('builds the embeddings response shape', () => {
    const response = buildEmbeddingsResponse({
      data: [{ index: 0, embedding: [0.1] }],
      model: 'e',
      usage: { prompt_tokens: 1 },
    });
    expect(response).toEqual({
      object: 'list',
      data: [{ object: 'embedding', index: 0, embedding: [0.1] }],
      model: 'e',
      usage: { prompt_tokens: 1, total_tokens: 1 },
    });
  });
});

describe('response helpers', () => {
  it('builds chat completions with tool calls', () => {
    const response = buildChatCompletionResponse({
      id: 'chatcmpl-1',
      model: 'm',
      created: 1,
      content: '',
      finishReason: 'tool_calls',
      toolCalls: [
        {
          id: 'c1',
          type: 'function',
          function: { name: 'f', arguments: '{}' },
        },
      ],
    });
    expect(response.object).toBe('chat.completion');
    expect(response.choices[0].message.content).toBe(null);
    expect(response.choices[0].message.tool_calls.length).toBe(1);
    expect(response.choices[0].finish_reason).toBe('tool_calls');
  });

  it('builds the OpenAI error shape', () => {
    expect(buildErrorResponse('bad', { type: 'x', code: 'c' })).toEqual({
      error: {
        message: 'bad',
        type: 'x',
        param: null,
        code: 'c',
      },
    });
    expect(buildErrorResponse('bad')).toEqual({
      error: {
        message: 'bad',
        type: 'invalid_request_error',
        param: null,
        code: null,
      },
    });
  });
});
