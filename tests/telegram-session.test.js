import { describe, it, expect } from 'test-anywhere';

import {
  TELEGRAM_SELECTORS,
  TELEGRAM_WEB_URL,
  createTelegramAsker,
  normalizeTelegramChat,
} from '../src/index.js';

/**
 * Fake commander that simulates the Telegram Web flow: the chat list, the
 * composer, and a message log where sending appends the user's message and
 * then the bot's reply. Structurally different from the generic asker fake
 * because Telegram needs a chat-open step and a two-message send.
 */
function fakeTelegramCommander({ history = [], replies = ['bot reply'] } = {}) {
  const calls = [];
  const messages = [...history];
  const pendingReplies = [...replies];
  let pending = '';
  return {
    calls,
    messages,
    async goto(options) {
      calls.push({ method: 'goto', options });
    },
    async waitForSelector(options) {
      calls.push({ method: 'waitForSelector', options });
      return true;
    },
    async click(options) {
      calls.push({ method: 'click', options });
    },
    async fill(options) {
      calls.push({ method: 'fill', options });
      pending = options.text;
    },
    keyboard: {
      async press(key) {
        calls.push({ method: 'keyboard.press', options: { key } });
        if (key === 'Enter' && pending !== '') {
          messages.push(pending);
          const next = pendingReplies.shift();
          if (next !== undefined) {
            messages.push(next);
          }
          pending = '';
        }
      },
    },
    async count(options) {
      calls.push({ method: 'count', options });
      return messages.length;
    },
    async evaluate(options) {
      calls.push({ method: 'evaluate', options });
      const [, index] = options.args;
      return messages[index] ?? '';
    },
  };
}

describe('normalizeTelegramChat', () => {
  it('accepts usernames, peer ids, and t.me links', () => {
    expect(normalizeTelegramChat('@alice_bot')).toBe('alice_bot');
    expect(normalizeTelegramChat('alice_bot')).toBe('alice_bot');
    expect(normalizeTelegramChat('https://t.me/alice_bot')).toBe('alice_bot');
    expect(normalizeTelegramChat('telegram.me/alice_bot')).toBe('alice_bot');
    expect(normalizeTelegramChat(123456)).toBe('123456');
    expect(normalizeTelegramChat('-100123456789')).toBe('-100123456789');
  });

  it('rejects values that are not safe selector fragments', () => {
    expect(() => normalizeTelegramChat('')).toThrow(/chat must be/);
    expect(() => normalizeTelegramChat('   ')).toThrow(/chat must be/);
    expect(() => normalizeTelegramChat(null)).toThrow(/chat must be/);
    expect(() => normalizeTelegramChat('bad chat')).toThrow(/not a valid/);
    expect(() => normalizeTelegramChat('a"b')).toThrow(/not a valid/);
    expect(() => normalizeTelegramChat('a]b')).toThrow(/not a valid/);
  });
});

describe('createTelegramAsker validation', () => {
  it('requires a chat reference', () => {
    const commander = fakeTelegramCommander();
    expect(() => createTelegramAsker({ commander })).toThrow(/chat must be/);
    expect(() => createTelegramAsker({ commander, chat: '' })).toThrow(
      /chat must be/
    );
  });

  it('requires an object selectors option', () => {
    const commander = fakeTelegramCommander();
    expect(() =>
      createTelegramAsker({ commander, chat: 'bot', selectors: 'x' })
    ).toThrow(/selectors must be an object/);
  });

  it('requires a function openChat when provided', () => {
    const commander = fakeTelegramCommander();
    expect(() =>
      createTelegramAsker({ commander, chat: 'bot', openChat: 'x' })
    ).toThrow(/openChat must be a function/);
  });

  it('requires the browser-commander commander surface', () => {
    expect(() => createTelegramAsker({ chat: 'bot' })).toThrow();
    expect(() => createTelegramAsker({ commander: {}, chat: 'bot' })).toThrow();
  });
});

describe('createTelegramAsker ask flow', () => {
  it('opens Telegram Web, opens the chat, and reads the bot reply', async () => {
    const commander = fakeTelegramCommander({ replies: ['42'] });
    const session = createTelegramAsker({ commander, chat: '@alice_bot' });
    const answer = await session.ask('what is 2+2?');
    expect(answer).toBe('42');

    const methods = commander.calls.map((call) => call.method);
    expect(methods).toEqual([
      'goto',
      'waitForSelector',
      'click',
      'count',
      'fill',
      'keyboard.press',
      'count',
      'evaluate',
    ]);
    expect(commander.calls[0].options).toEqual({ url: TELEGRAM_WEB_URL });
    const chatClick = commander.calls.find((call) => call.method === 'click');
    expect(chatClick.options.selector).toBe('[data-peer-id="alice_bot"]');
    const fill = commander.calls.find((call) => call.method === 'fill');
    expect(fill.options).toEqual({
      selector: TELEGRAM_SELECTORS.composer,
      text: 'what is 2+2?',
    });
    const press = commander.calls.find(
      (call) => call.method === 'keyboard.press'
    );
    expect(press.options.key).toBe('Enter');
  });

  it('waits for the prompt plus one reply before reading (minNew 2)', async () => {
    const commander = fakeTelegramCommander({
      history: ['old message'],
      replies: ['first', 'second'],
    });
    const session = createTelegramAsker({ commander, chat: 'bot' });
    const first = await session.ask('one');
    expect(first).toBe('first');
    const second = await session.ask('two');
    expect(second).toBe('second');
    // The extractor reads the newest message, never the user's own prompt.
    const lastRead = commander.calls.findLast(
      (call) => call.method === 'evaluate'
    );
    expect(lastRead.options.args[1]).toBe(4);
  });

  it('times out when the bot never replies', async () => {
    const commander = fakeTelegramCommander({ replies: [] });
    const session = createTelegramAsker({
      commander,
      chat: 'bot',
      answerTimeout: 100,
    });
    let message = '';
    try {
      await session.ask('hello');
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain('timed out');
    expect(message).toContain('2 new answers');
  });

  it('opens the page and the chat only once', async () => {
    const commander = fakeTelegramCommander({ replies: ['a', 'b'] });
    const session = createTelegramAsker({ commander, chat: 'bot' });
    await session.ask('one');
    await session.ask('two');
    const gotos = commander.calls.filter(
      (call) => call.method === 'goto'
    ).length;
    const clicks = commander.calls.filter(
      (call) => call.method === 'click'
    ).length;
    expect(gotos).toBe(1);
    expect(clicks).toBe(1);
  });

  it('supports a custom openChat step', async () => {
    const commander = fakeTelegramCommander({ replies: ['hi'] });
    const opened = [];
    const session = createTelegramAsker({
      commander,
      chat: 'bot',
      openChat: async (cmd, chat) => {
        opened.push(chat);
        await cmd.click({ selector: '[data-search-result]' });
      },
    });
    await session.ask('hello');
    expect(opened).toEqual(['bot']);
    const clicks = commander.calls.filter((call) => call.method === 'click');
    expect(clicks[0].options.selector).toBe('[data-search-result]');
  });

  it('honors selector overrides', async () => {
    const commander = fakeTelegramCommander({ replies: ['ok'] });
    const session = createTelegramAsker({
      commander,
      chat: 'bot',
      selectors: {
        webUrl: 'https://web.example.test/',
        composer: 'div.custom-composer',
        answer: 'div.custom-answer',
        chatEntry: '[data-chat="{chat}"]',
      },
    });
    await session.ask('hello');
    expect(commander.calls[0].options.url).toBe('https://web.example.test/');
    const click = commander.calls.find((call) => call.method === 'click');
    expect(click.options.selector).toBe('[data-chat="bot"]');
    const fill = commander.calls.find((call) => call.method === 'fill');
    expect(fill.options.selector).toBe('div.custom-composer');
  });

  it('throws on an empty prompt', async () => {
    const commander = fakeTelegramCommander();
    const session = createTelegramAsker({ commander, chat: 'bot' });
    let message = '';
    try {
      await session.ask('   ');
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain('non-empty string');
  });

  it('exposes an explicit open that navigates and opens the chat', async () => {
    const commander = fakeTelegramCommander();
    const session = createTelegramAsker({ commander, chat: 'bot' });
    await session.open();
    const methods = commander.calls.map((call) => call.method);
    expect(methods).toEqual(['goto', 'waitForSelector', 'click']);
  });
});
