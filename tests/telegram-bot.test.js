import { describe, it, expect } from 'test-anywhere';

import {
  TelegramApiError,
  createEchoProvider,
  createGatewayBotComplete,
  createProviderRegistry,
  createTelegramBot,
  createTelegramClient,
  createTelegramWebhookHandler,
  extractUpdateText,
  splitTelegramText,
} from '../src/index.js';
import { runCli } from '../bin/any-ai-api.js';

function defaultResponder({ method }) {
  return { ok: true, result: method === 'getUpdates' ? [] : true };
}

function createFetchStub(responder = defaultResponder) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    const method = url.slice(url.lastIndexOf('/') + 1);
    calls.push({ method, url, body });
    const payload = await responder({ method, body, calls });
    if (payload instanceof Error) {
      throw payload;
    }
    return { ok: true, status: 200, json: async () => payload };
  };
  return { fetchImpl, calls };
}

function messageUpdate({
  updateId = 1,
  chatId = 42,
  text = 'hello',
  messageId = 7,
} = {}) {
  return {
    update_id: updateId,
    message: { message_id: messageId, chat: { id: chatId }, text },
  };
}

describe('splitTelegramText', () => {
  it('returns short text as a single chunk', () => {
    expect(splitTelegramText('hello')).toEqual(['hello']);
  });

  it('splits long text into bounded chunks', () => {
    const chunks = splitTelegramText('a'.repeat(5000), 4096);
    expect(chunks.length).toBe(2);
    expect(chunks[0].length).toBe(4096);
    expect(chunks[1].length).toBe(904);
  });

  it('rejects invalid input', () => {
    expect(() => splitTelegramText(42)).toThrow();
    expect(() => splitTelegramText('x', 0)).toThrow();
  });
});

describe('extractUpdateText', () => {
  it('returns the text of a plain message', () => {
    expect(extractUpdateText(messageUpdate({ text: 'hi' }))).toBe('hi');
  });

  it('ignores updates without answerable text', () => {
    expect(extractUpdateText({ update_id: 1 })).toBeNull();
    expect(extractUpdateText(messageUpdate({ text: '   ' }))).toBeNull();
    expect(extractUpdateText(null)).toBeNull();
  });
});

describe('createTelegramClient', () => {
  it('requires a non-empty token', () => {
    expect(() => createTelegramClient({ token: '' })).toThrow();
    expect(() => createTelegramClient({})).toThrow();
  });

  it('resolves the result of a successful call', async () => {
    const stub = createFetchStub(() => ({
      ok: true,
      result: [{ update_id: 3 }],
    }));
    const client = createTelegramClient({ token: 't', fetch: stub.fetchImpl });
    expect(await client.getUpdates()).toEqual([{ update_id: 3 }]);
    expect(stub.calls[0].url).toBe('https://api.telegram.org/bott/getUpdates');
  });

  it('throws TelegramApiError with the Telegram details', async () => {
    const stub = createFetchStub(() => ({
      ok: false,
      error_code: 429,
      description: 'Too Many Requests',
      parameters: { retry_after: 5 },
    }));
    const client = createTelegramClient({ token: 't', fetch: stub.fetchImpl });
    let caught;
    try {
      await client.getUpdates();
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof TelegramApiError).toBe(true);
    expect(caught.message).toBe('Too Many Requests');
    expect(caught.errorCode).toBe(429);
    expect(caught.retryAfter).toBe(5);
  });

  it('throws when the transport fails', async () => {
    const stub = createFetchStub(() => new Error('network down'));
    const client = createTelegramClient({ token: 't', fetch: stub.fetchImpl });
    let caught;
    try {
      await client.sendMessage({ chatId: 1, text: 'x' });
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof TelegramApiError).toBe(true);
    expect(caught.message).toContain('network down');
  });

  it('maps getUpdates options to the Bot API parameter names', async () => {
    const stub = createFetchStub();
    const client = createTelegramClient({ token: 't', fetch: stub.fetchImpl });
    await client.getUpdates({
      offset: 10,
      timeout: 5,
      allowedUpdates: ['message'],
    });
    expect(stub.calls[0].body).toEqual({
      offset: 10,
      timeout: 5,
      allowed_updates: ['message'],
    });
  });
});

describe('createTelegramBot', () => {
  it('requires a complete function', () => {
    expect(() => createTelegramBot({ token: 't' })).toThrow();
  });

  it('replies to a text message with a typing action and reply link', async () => {
    const stub = createFetchStub();
    const client = createTelegramClient({ token: 't', fetch: stub.fetchImpl });
    const bot = createTelegramBot({
      token: 't',
      client,
      complete: async (text, update) => {
        expect(text).toBe('hello');
        expect(update.update_id).toBe(1);
        return 'pong';
      },
    });
    expect(await bot.processUpdate(messageUpdate())).toBe('pong');
    const actions = stub.calls.map((call) => call.method);
    expect(actions).toEqual(['sendChatAction', 'sendMessage']);
    expect(stub.calls[0].body.action).toBe('typing');
    expect(stub.calls[1].body).toEqual({
      chat_id: 42,
      text: 'pong',
      reply_to_message_id: 7,
    });
  });

  it('sends long replies as consecutive chunks', async () => {
    const stub = createFetchStub();
    const client = createTelegramClient({ token: 't', fetch: stub.fetchImpl });
    const bot = createTelegramBot({
      token: 't',
      client,
      complete: async () => 'a'.repeat(5000),
    });
    await bot.processUpdate(messageUpdate());
    const sends = stub.calls.filter((call) => call.method === 'sendMessage');
    expect(sends.length).toBe(2);
  });

  it('skips updates without text', async () => {
    const stub = createFetchStub();
    const client = createTelegramClient({ token: 't', fetch: stub.fetchImpl });
    const bot = createTelegramBot({
      token: 't',
      client,
      complete: async () => 'pong',
    });
    expect(await bot.processUpdate({ update_id: 2 })).toBeNull();
    expect(stub.calls.length).toBe(0);
  });

  it('reports completion failures back to the chat by default', async () => {
    const stub = createFetchStub();
    const client = createTelegramClient({ token: 't', fetch: stub.fetchImpl });
    const bot = createTelegramBot({
      token: 't',
      client,
      complete: async () => {
        throw new Error('upstream down');
      },
    });
    expect(await bot.processUpdate(messageUpdate())).toBeNull();
    const sends = stub.calls.filter((call) => call.method === 'sendMessage');
    expect(sends.length).toBe(1);
    expect(sends[0].body.text).toContain('upstream down');
  });

  it('routes completion failures through onError when provided', async () => {
    const stub = createFetchStub();
    const client = createTelegramClient({ token: 't', fetch: stub.fetchImpl });
    const errors = [];
    const bot = createTelegramBot({
      token: 't',
      client,
      complete: async () => {
        throw new Error('upstream down');
      },
      onError: (error) => errors.push(error),
    });
    await bot.processUpdate(messageUpdate());
    expect(errors.length).toBe(1);
    expect(errors[0].message).toBe('upstream down');
    expect(
      stub.calls.filter((call) => call.method === 'sendMessage').length
    ).toBe(0);
  });

  it('long-polls until stopped and advances the offset', async () => {
    let polls = 0;
    const stub = createFetchStub(({ method }) => {
      if (method !== 'getUpdates') {
        return { ok: true, result: true };
      }
      polls += 1;
      if (polls === 1) {
        return { ok: true, result: [messageUpdate({ updateId: 5 })] };
      }
      bot.stop();
      return { ok: true, result: [] };
    });
    const client = createTelegramClient({ token: 't', fetch: stub.fetchImpl });
    const bot = createTelegramBot({
      token: 't',
      client,
      complete: async () => 'pong',
      backoffMs: 1,
    });
    await bot.start();
    expect(polls).toBe(2);
    const sends = stub.calls.filter((call) => call.method === 'sendMessage');
    expect(sends.length).toBe(1);
    expect(sends[0].body.reply_to_message_id).toBe(7);
    const secondPoll = stub.calls.filter(
      (call) => call.method === 'getUpdates'
    )[1];
    expect(secondPoll.body.offset).toBe(6);
  });

  it('reports poll errors and keeps running until stopped', async () => {
    const errors = [];
    let polls = 0;
    const stub = createFetchStub(({ method }) => {
      if (method !== 'getUpdates') {
        return { ok: true, result: true };
      }
      polls += 1;
      if (polls === 1) {
        return new Error('network down');
      }
      if (polls === 2) {
        return { ok: true, result: [messageUpdate({ updateId: 9 })] };
      }
      bot.stop();
      return { ok: true, result: [] };
    });
    const client = createTelegramClient({ token: 't', fetch: stub.fetchImpl });
    const bot = createTelegramBot({
      token: 't',
      client,
      complete: async () => 'pong',
      onError: (error) => errors.push(error),
      backoffMs: 1,
    });
    await bot.start();
    expect(errors.length).toBe(1);
    expect(errors[0].message).toContain('network down');
    const sends = stub.calls.filter((call) => call.method === 'sendMessage');
    expect(sends.length).toBe(1);
    expect(sends[0].body.reply_to_message_id).toBe(7);
  });
});

describe('createTelegramWebhookHandler', () => {
  function handlerWithSecret(secretToken) {
    const stub = createFetchStub();
    const handler = createTelegramWebhookHandler({
      token: 't',
      client: createTelegramClient({ token: 't', fetch: stub.fetchImpl }),
      secretToken,
      complete: async () => 'pong',
    });
    return { handler, stub };
  }

  it('rejects updates with a mismatched secret token', async () => {
    const { handler } = handlerWithSecret('s3cret');
    let caught;
    try {
      await handler.handleUpdate(messageUpdate(), {
        headers: { 'x-telegram-bot-api-secret-token': 'wrong' },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof TelegramApiError).toBe(true);
    expect(caught.statusCode).toBe(403);
  });

  it('accepts updates with the matching secret token', async () => {
    const { handler, stub } = handlerWithSecret('s3cret');
    const outcome = await handler.handleUpdate(messageUpdate(), {
      headers: { 'X-Telegram-Bot-Api-Secret-Token': 's3cret' },
    });
    expect(outcome).toEqual({ ok: true });
    expect(stub.calls.some((call) => call.method === 'sendMessage')).toBe(true);
  });

  it('processes updates when no secret token is configured', async () => {
    const { handler, stub } = handlerWithSecret(undefined);
    await handler.handleUpdate(messageUpdate(), { headers: {} });
    expect(stub.calls.some((call) => call.method === 'sendMessage')).toBe(true);
  });
});

describe('createGatewayBotComplete', () => {
  it('requires a registry and a model', () => {
    expect(() => createGatewayBotComplete({ model: 'echo' })).toThrow();
    expect(() =>
      createGatewayBotComplete({ registry: createProviderRegistry() })
    ).toThrow();
  });

  it('answers through the registry', async () => {
    const registry = createProviderRegistry([createEchoProvider()]);
    const complete = createGatewayBotComplete({ registry, model: 'echo' });
    expect(await complete('hello')).toBe('hello');
  });

  it('throws for unknown models', async () => {
    const registry = createProviderRegistry([createEchoProvider()]);
    const complete = createGatewayBotComplete({ registry, model: 'nope' });
    let caught;
    try {
      await complete('hi');
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof Error).toBe(true);
    expect(caught.message).toBe('Unknown model: nope');
  });

  it('falls back to the next candidate when the first fails', async () => {
    const broken = {
      name: 'broken',
      models: ['broken-model'],
      chatCompletion: async () => {
        throw new Error('upstream down');
      },
    };
    const registry = createProviderRegistry([broken, createEchoProvider()]);
    const complete = createGatewayBotComplete({
      registry,
      model: 'broken-model',
      fallbacks: ['echo'],
    });
    expect(await complete('hi')).toBe('hi');
  });

  it('prepends the system prompt and passes the resolved model', async () => {
    let seenMessages;
    let seenModel;
    const capture = {
      name: 'capture',
      models: ['capture-model'],
      chatCompletion: async ({ model, messages }) => {
        seenModel = model;
        seenMessages = messages;
        return { content: 'ok' };
      },
    };
    const registry = createProviderRegistry([capture]);
    const complete = createGatewayBotComplete({
      registry,
      model: 'capture-model',
      systemPrompt: 'Be brief.',
    });
    expect(await complete('hello')).toBe('ok');
    expect(seenModel).toBe('capture-model');
    expect(seenMessages).toEqual([
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'hello' },
    ]);
  });
});

describe('telegram CLI command', () => {
  it('lists the command in help', () => {
    const lines = [];
    const code = runCli(['--help'], { stdout: (line) => lines.push(line) });
    expect(code).toBe(0);
    expect(lines.join('\n')).toContain('telegram');
  });

  it('requires a bot token', async () => {
    const errors = [];
    const code = await runCli(['telegram'], {
      env: {},
      stdout: () => {},
      stderr: (message) => errors.push(message),
    });
    expect(code).toBe(1);
    expect(errors[0]).toContain('bot token');
  });

  it('requires configured providers', async () => {
    const errors = [];
    const code = await runCli(['telegram', '--token', 'abc'], {
      env: {},
      stdout: () => {},
      stderr: (message) => errors.push(message),
    });
    expect(code).toBe(1);
    expect(errors[0]).toContain('No providers configured');
  });
});
