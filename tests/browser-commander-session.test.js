import { describe, it, expect } from 'test-anywhere';

import { createBrowserCommanderAsker } from '../src/index.js';

function fakeCommander({
  answers = ['the answer'],
  sendOn = 'click',
  echo = false,
  echoOnly = false,
} = {}) {
  const calls = [];
  const messages = [];
  let answerIndex = 0;
  let lastText = '';
  const send = () => {
    if (echo) {
      messages.push(`echo: ${lastText}`);
      if (echoOnly) {
        return;
      }
    }
    const next = answers[Math.min(answerIndex, answers.length - 1)];
    answerIndex += 1;
    messages.push(next);
  };
  return {
    calls,
    messages,
    async goto(options) {
      calls.push({ method: 'goto', options });
      messages.length = 0;
    },
    async waitForSelector(options) {
      calls.push({ method: 'waitForSelector', options });
      return true;
    },
    async fill(options) {
      calls.push({ method: 'fill', options });
      lastText = options.text;
      if (sendOn === 'fill') {
        send();
      }
    },
    async click(options) {
      calls.push({ method: 'click', options });
      if (sendOn === 'click') {
        send();
      }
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
    keyboard: {
      async press(key) {
        calls.push({ method: 'keyboard.press', options: { key } });
        if (sendOn === 'enter') {
          send();
        }
      },
    },
  };
}

const baseSite = {
  url: 'https://chat.example.com',
  composer: 'div.composer',
  submit: 'button.send',
  answer: 'div.assistant-message',
};

describe('createBrowserCommanderAsker validation', () => {
  it('requires a commander with the verified browser-commander surface', () => {
    expect(() => createBrowserCommanderAsker({ site: baseSite })).toThrow();
    expect(() =>
      createBrowserCommanderAsker({ commander: {}, site: baseSite })
    ).toThrow();
    expect(() =>
      createBrowserCommanderAsker({
        commander: {
          goto: async () => {},
          fill: async () => {},
          waitForSelector: async () => true,
        },
        site: baseSite,
      })
    ).toThrow();
  });

  it('requires a site url and composer', () => {
    const commander = fakeCommander();
    expect(() =>
      createBrowserCommanderAsker({ commander, site: {} })
    ).toThrow();
    expect(() =>
      createBrowserCommanderAsker({
        commander,
        site: { url: 'https://x.test', composer: '' },
      })
    ).toThrow();
  });

  it('requires an answer selector or readAnswer function', () => {
    const commander = fakeCommander();
    expect(() =>
      createBrowserCommanderAsker({
        commander,
        site: { url: 'https://x.test', composer: 'div.c' },
      })
    ).toThrow();
  });

  it("requires keyboard.press when submit is 'enter'", () => {
    expect(() =>
      createBrowserCommanderAsker({
        commander: {
          goto: async () => {},
          fill: async () => {},
          waitForSelector: async () => true,
          count: async () => 0,
          evaluate: async () => '',
        },
        site: { ...baseSite, submit: 'enter' },
      })
    ).toThrow();
  });

  it('rejects an invalid minNew', () => {
    const commander = fakeCommander();
    expect(() =>
      createBrowserCommanderAsker({
        commander,
        site: { ...baseSite, minNew: 0 },
      })
    ).toThrow(/minNew must be an integer/);
    expect(() =>
      createBrowserCommanderAsker({
        commander,
        site: { ...baseSite, minNew: 1.5 },
      })
    ).toThrow(/minNew must be an integer/);
  });
});

describe('createBrowserCommanderAsker ask flow', () => {
  it('opens the page and waits for the composer on the first ask', async () => {
    const commander = fakeCommander();
    const session = createBrowserCommanderAsker({ commander, site: baseSite });
    await session.ask('hello');
    const methods = commander.calls.map((call) => call.method);
    expect(methods).toEqual([
      'goto',
      'waitForSelector',
      'count',
      'fill',
      'click',
      'count',
      'evaluate',
    ]);
    expect(commander.calls[0].options).toEqual({ url: baseSite.url });
    expect(commander.calls[1].options.selector).toBe(baseSite.composer);
  });

  it('does not reopen the page on subsequent asks', async () => {
    const commander = fakeCommander({ answers: ['first', 'second'] });
    const session = createBrowserCommanderAsker({ commander, site: baseSite });
    await session.ask('first');
    await session.ask('second');
    const gotoCount = commander.calls.filter(
      (call) => call.method === 'goto'
    ).length;
    expect(gotoCount).toBe(1);
    const fills = commander.calls.filter((call) => call.method === 'fill');
    expect(fills.map((call) => call.options.text)).toEqual(['first', 'second']);
  });

  it('reads the newest message, not an earlier one', async () => {
    const commander = fakeCommander({ answers: ['first', 'second'] });
    const session = createBrowserCommanderAsker({ commander, site: baseSite });
    await session.ask('first');
    const second = await session.ask('second');
    expect(second).toBe('second');
    const lastRead = commander.calls.findLast(
      (call) => call.method === 'evaluate'
    );
    expect(lastRead.options.args[1]).toBe(1);
  });

  it('fills the composer with the prompt', async () => {
    const commander = fakeCommander();
    const session = createBrowserCommanderAsker({ commander, site: baseSite });
    await session.ask('what is 2+2?');
    const fill = commander.calls.find((call) => call.method === 'fill');
    expect(fill.options).toEqual({
      selector: baseSite.composer,
      text: 'what is 2+2?',
    });
  });

  it('clicks submit when a submit selector is given', async () => {
    const commander = fakeCommander();
    const session = createBrowserCommanderAsker({ commander, site: baseSite });
    await session.ask('hi');
    const click = commander.calls.find((call) => call.method === 'click');
    expect(click.options.selector).toBe(baseSite.submit);
  });

  it("presses Enter when submit is 'enter'", async () => {
    const commander = fakeCommander({ sendOn: 'enter' });
    const session = createBrowserCommanderAsker({
      commander,
      site: { ...baseSite, submit: 'enter' },
    });
    const answer = await session.ask('hi');
    expect(answer).toBe('the answer');
    const press = commander.calls.find(
      (call) => call.method === 'keyboard.press'
    );
    expect(press.options.key).toBe('Enter');
    const clickCount = commander.calls.filter(
      (call) => call.method === 'click'
    ).length;
    expect(clickCount).toBe(0);
  });

  it('skips the click when no submit selector is given', async () => {
    const commander = fakeCommander({ sendOn: 'fill' });
    const session = createBrowserCommanderAsker({
      commander,
      site: {
        url: baseSite.url,
        composer: baseSite.composer,
        answer: baseSite.answer,
      },
    });
    await session.ask('hi');
    const clickCount = commander.calls.filter(
      (call) => call.method === 'click'
    ).length;
    expect(clickCount).toBe(0);
  });

  it('returns the extracted answer text', async () => {
    const commander = fakeCommander({ answers: ['four'] });
    const session = createBrowserCommanderAsker({ commander, site: baseSite });
    const answer = await session.ask('what is 2+2?');
    expect(answer).toBe('four');
  });

  it('times out when no new answer appears', async () => {
    const commander = fakeCommander({ answers: [''] });
    const session = createBrowserCommanderAsker({
      commander,
      site: { ...baseSite, answerTimeout: 100 },
    });
    let message = '';
    try {
      await session.ask('hi');
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain('timed out');
  });
});

describe('createBrowserCommanderAsker minNew answer waiting', () => {
  it('reads the newest match once minNew matches appear', async () => {
    const commander = fakeCommander({ echo: true });
    const session = createBrowserCommanderAsker({
      commander,
      site: { ...baseSite, minNew: 2 },
    });
    const answer = await session.ask('hi');
    expect(answer).toBe('the answer');
    const lastRead = commander.calls.findLast(
      (call) => call.method === 'evaluate'
    );
    expect(lastRead.options.args[1]).toBe(1);
  });

  it('keeps waiting while fewer than minNew matches exist', async () => {
    const commander = fakeCommander({ echo: true, echoOnly: true });
    const session = createBrowserCommanderAsker({
      commander,
      site: { ...baseSite, minNew: 2, answerTimeout: 100 },
    });
    let message = '';
    try {
      await session.ask('hi');
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain('timed out');
    expect(message).toContain('2 new answers');
  });

  it('uses a custom readAnswer extractor when provided', async () => {
    const commander = fakeCommander();
    const session = createBrowserCommanderAsker({
      commander,
      site: {
        url: baseSite.url,
        composer: baseSite.composer,
        readAnswer: async (cmd) => `custom:${cmd.calls.length}`,
      },
    });
    const answer = await session.ask('hi');
    expect(answer.startsWith('custom:')).toBe(true);
    const answerCount = commander.calls.filter(
      (call) => call.method === 'count'
    ).length;
    expect(answerCount).toBe(0);
  });

  it('throws on an empty prompt', async () => {
    const commander = fakeCommander();
    const session = createBrowserCommanderAsker({ commander, site: baseSite });
    let message = '';
    try {
      await session.ask('   ');
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain('non-empty string');
  });

  it('exposes an explicit open that navigates and waits', async () => {
    const commander = fakeCommander();
    const session = createBrowserCommanderAsker({ commander, site: baseSite });
    await session.open();
    const methods = commander.calls.map((call) => call.method);
    expect(methods).toEqual(['goto', 'waitForSelector']);
  });
});
