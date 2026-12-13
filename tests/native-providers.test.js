import { describe, it, expect } from 'test-anywhere';

import { createAnthropicProvider, createGoogleProvider } from '../src/index.js';

function json(payload, { status = 200 } = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function sse(events) {
  return new Response(events.join(''), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

function sseEvent(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

describe('Anthropic provider', () => {
  it('translates the OpenAI request into the Messages API shape', async () => {
    let captured;
    const provider = createAnthropicProvider({
      apiKey: 'ant-key',
      fetch: async (url, init) => {
        captured = { url: String(url), init };
        return json({
          content: [
            { type: 'text', text: 'Hello' },
            { type: 'tool_use', id: 'tool-1', name: 'lookup', input: { q: 1 } },
          ],
          stop_reason: 'tool_use',
          usage: { input_tokens: 3, output_tokens: 4 },
        });
      },
    });

    const result = await provider.chatCompletion({
      model: 'claude-3-5-sonnet',
      maxTokens: 256,
      temperature: 0.2,
      stop: 'END',
      messages: [
        { role: 'system', content: 'Be terse.' },
        { role: 'user', content: 'Find one' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'tool-1',
              type: 'function',
              function: { name: 'lookup', arguments: '{"q":1}' },
            },
          ],
        },
        { role: 'tool', tool_call_id: 'tool-1', content: '{"ok":true}' },
      ],
      tools: [
        {
          type: 'function',
          function: {
            name: 'lookup',
            description: 'Look up a record',
            parameters: { type: 'object' },
          },
        },
      ],
      toolChoice: { type: 'function', function: { name: 'lookup' } },
    });

    expect(captured.url).toBe('https://api.anthropic.com/v1/messages');
    expect(captured.init.headers['x-api-key']).toBe('ant-key');
    expect(captured.init.headers['anthropic-version']).toBe('2023-06-01');
    const body = JSON.parse(captured.init.body);
    expect(body.system).toBe('Be terse.');
    expect(body.max_tokens).toBe(256);
    expect(body.temperature).toBe(0.2);
    expect(body.stop_sequences).toEqual(['END']);
    expect(body.messages[0]).toEqual({
      role: 'user',
      content: [{ type: 'text', text: 'Find one' }],
    });
    expect(body.messages[1].content[0]).toEqual({
      type: 'tool_use',
      id: 'tool-1',
      name: 'lookup',
      input: { q: 1 },
    });
    expect(body.messages[2]).toEqual({
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: 'tool-1',
          content: '{"ok":true}',
        },
      ],
    });
    expect(body.tools).toEqual([
      {
        name: 'lookup',
        description: 'Look up a record',
        input_schema: { type: 'object' },
      },
    ]);
    expect(body.tool_choice).toEqual({ type: 'tool', name: 'lookup' });

    expect(result.content).toBe('Hello');
    expect(result.finishReason).toBe('tool_calls');
    expect(result.toolCalls).toEqual([
      {
        id: 'tool-1',
        type: 'function',
        function: { name: 'lookup', arguments: '{"q":1}' },
      },
    ]);
    expect(result.usage).toEqual({
      prompt_tokens: 3,
      completion_tokens: 4,
      total_tokens: 7,
    });
  });

  it('sends images as base64 blocks when the source is a data URL', async () => {
    let body;
    const provider = createAnthropicProvider({
      apiKey: 'k',
      fetch: async (_url, init) => {
        body = JSON.parse(init.body);
        return json({ content: [{ type: 'text', text: 'ok' }] });
      },
    });
    await provider.chatCompletion({
      model: 'claude',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'What is this?' },
            {
              type: 'image_url',
              image_url: { url: 'data:image/png;base64,AAAA' },
            },
          ],
        },
      ],
    });
    expect(body.messages[0].content[1]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'AAAA' },
    });
  });
});

describe('Anthropic provider streaming', () => {
  it('streams text, reasoning, tools, and merged usage', async () => {
    const provider = createAnthropicProvider({
      apiKey: 'k',
      fetch: async () =>
        sse([
          sseEvent('message_start', {
            type: 'message_start',
            message: { usage: { input_tokens: 5, output_tokens: 0 } },
          }),
          sseEvent('content_block_delta', {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text: 'Hi' },
          }),
          sseEvent('content_block_delta', {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'thinking_delta', thinking: 'hmm' },
          }),
          sseEvent('content_block_start', {
            type: 'content_block_start',
            index: 1,
            content_block: { type: 'tool_use', id: 't1', name: 'f' },
          }),
          sseEvent('content_block_delta', {
            type: 'content_block_delta',
            index: 1,
            delta: { type: 'input_json_delta', partial_json: '{"a":1}' },
          }),
          sseEvent('message_delta', {
            type: 'message_delta',
            delta: { stop_reason: 'end_turn' },
            usage: { output_tokens: 2 },
          }),
        ]),
    });

    const chunks = [];
    for await (const chunk of provider.chatCompletionStream({
      model: 'claude',
      messages: [{ role: 'user', content: 'hi' }],
    })) {
      chunks.push(chunk);
    }

    expect(chunks[0].usage).toEqual({
      prompt_tokens: 5,
      completion_tokens: 0,
      total_tokens: 5,
    });
    expect(chunks.some((chunk) => chunk.contentDelta === 'Hi')).toBe(true);
    expect(chunks.some((chunk) => chunk.reasoningDelta === 'hmm')).toBe(true);
    expect(
      chunks.some(
        (chunk) => chunk.toolCallDeltas?.[0]?.function?.arguments === '{"a":1}'
      )
    ).toBe(true);
    const last = chunks[chunks.length - 1];
    expect(last.finishReason).toBe('stop');
    expect(last.usage).toEqual({
      prompt_tokens: 5,
      completion_tokens: 2,
      total_tokens: 7,
    });
  });
});

describe('Anthropic provider discovery', () => {
  it('discovers models across pages', async () => {
    const pages = [
      { data: [{ id: 'claude-a' }], has_more: true, last_id: 'claude-a' },
      { data: [{ id: 'claude-b' }], has_more: false },
    ];
    let calls = 0;
    const provider = createAnthropicProvider({
      apiKey: 'k',
      fetch: async () => json(pages[calls++]),
    });
    expect(await provider.listModels()).toEqual(['claude-a', 'claude-b']);
    expect(calls).toBe(2);
  });
});

describe('Google provider', () => {
  it('translates messages, tools, and structured output', async () => {
    let captured;
    const provider = createGoogleProvider({
      apiKey: 'google-key',
      fetch: async (url, init) => {
        captured = { url: String(url), init };
        return json({
          candidates: [
            {
              content: {
                parts: [
                  { text: 'Sure' },
                  { functionCall: { name: 'lookup', args: { q: 2 } } },
                ],
              },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: {
            promptTokenCount: 2,
            candidatesTokenCount: 3,
            totalTokenCount: 5,
          },
        });
      },
    });

    const result = await provider.chatCompletion({
      model: 'gemini-2.0-flash',
      maxTokens: 100,
      temperature: 0.5,
      messages: [
        { role: 'system', content: 'Be helpful.' },
        { role: 'user', content: 'Find two' },
      ],
      tools: [
        {
          type: 'function',
          function: {
            name: 'lookup',
            parameters: {
              type: 'object',
              additionalProperties: false,
              properties: { q: { type: 'number' } },
            },
          },
        },
      ],
      responseFormat: {
        type: 'json_schema',
        json_schema: { schema: { type: 'object' } },
      },
    });

    expect(captured.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent'
    );
    expect(captured.init.headers['x-goog-api-key']).toBe('google-key');
    const body = JSON.parse(captured.init.body);
    expect(body.systemInstruction).toEqual({
      parts: [{ text: 'Be helpful.' }],
    });
    expect(body.contents).toEqual([
      { role: 'user', parts: [{ text: 'Find two' }] },
    ]);
    expect(body.tools[0].functionDeclarations[0]).toEqual({
      name: 'lookup',
      description: '',
      parameters: {
        type: 'object',
        properties: { q: { type: 'number' } },
      },
    });
    expect(body.generationConfig).toEqual({
      maxOutputTokens: 100,
      temperature: 0.5,
      responseMimeType: 'application/json',
      responseSchema: { type: 'object' },
    });

    expect(result.content).toBe('Sure');
    expect(result.finishReason).toBe('tool_calls');
    expect(result.toolCalls).toEqual([
      {
        id: 'call_0',
        type: 'function',
        function: { name: 'lookup', arguments: '{"q":2}' },
      },
    ]);
    expect(result.usage).toEqual({
      prompt_tokens: 2,
      completion_tokens: 3,
      total_tokens: 5,
    });
  });

  it('maps tool results back to function responses', async () => {
    let body;
    const provider = createGoogleProvider({
      apiKey: 'k',
      fetch: async (_url, init) => {
        body = JSON.parse(init.body);
        return json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] });
      },
    });
    await provider.chatCompletion({
      model: 'gemini',
      messages: [
        { role: 'user', content: 'Use the tool' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [
            {
              id: 'c1',
              type: 'function',
              function: { name: 'lookup', arguments: '{}' },
            },
          ],
        },
        { role: 'tool', tool_call_id: 'c1', content: '{"answer":42}' },
      ],
    });
    expect(body.contents[1]).toEqual({
      role: 'model',
      parts: [{ functionCall: { name: 'lookup', args: {} } }],
    });
    expect(body.contents[2]).toEqual({
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: 'lookup',
            response: { answer: 42 },
            id: 'c1',
          },
        },
      ],
    });
  });
});

describe('Google provider streaming', () => {
  it('streams text and usage', async () => {
    const provider = createGoogleProvider({
      apiKey: 'k',
      fetch: async () =>
        sse([
          `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Hi' }] } }] })}\n\n`,
          `data: ${JSON.stringify({
            candidates: [
              {
                content: { parts: [{ text: ' there' }] },
                finishReason: 'STOP',
              },
            ],
            usageMetadata: {
              promptTokenCount: 1,
              candidatesTokenCount: 2,
            },
          })}\n\n`,
        ]),
    });
    const chunks = [];
    for await (const chunk of provider.chatCompletionStream({
      model: 'gemini',
      messages: [{ role: 'user', content: 'hi' }],
    })) {
      chunks.push(chunk);
    }
    expect(chunks.map((chunk) => chunk.contentDelta).filter(Boolean)).toEqual([
      'Hi',
      ' there',
    ]);
    expect(chunks[chunks.length - 1]).toEqual({
      finishReason: 'stop',
      usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
    });
  });
});

describe('Google provider discovery and embeddings', () => {
  it('lists only models that support generateContent', async () => {
    let calls = 0;
    const provider = createGoogleProvider({
      apiKey: 'k',
      fetch: async () => {
        calls += 1;
        if (calls === 1) {
          return json({
            models: [
              {
                name: 'models/gemini-a',
                supportedGenerationMethods: ['generateContent'],
              },
              {
                name: 'models/embed-only',
                supportedGenerationMethods: ['embedContent'],
              },
            ],
            nextPageToken: 'next',
          });
        }
        return json({ models: [{ name: 'models/gemini-b' }] });
      },
    });
    expect(await provider.listModels()).toEqual(['gemini-a', 'gemini-b']);
  });

  it('serves batch embeddings', async () => {
    let body;
    const provider = createGoogleProvider({
      apiKey: 'k',
      fetch: async (_url, init) => {
        body = JSON.parse(init.body);
        return json({
          embeddings: [{ values: [0.1, 0.2] }, { values: [0.3, 0.4] }],
        });
      },
    });
    const result = await provider.embeddings({
      model: 'text-embedding-004',
      input: ['one', 'two'],
      dimensions: 2,
    });
    expect(body.requests.length).toBe(2);
    expect(body.requests[0]).toEqual({
      model: 'models/text-embedding-004',
      content: { parts: [{ text: 'one' }] },
      outputDimensionality: 2,
    });
    expect(result.data).toEqual([
      { object: 'embedding', index: 0, embedding: [0.1, 0.2] },
      { object: 'embedding', index: 1, embedding: [0.3, 0.4] },
    ]);
  });
});
