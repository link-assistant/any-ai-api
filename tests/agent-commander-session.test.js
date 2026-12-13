import { describe, it, expect } from 'test-anywhere';

import {
  ProviderError,
  createAgentCommanderAsker,
  createAgentProvider,
  launchAgentSession,
} from '../src/index.js';

/**
 * Fake agent-commander factory: records the launch options and the start
 * options, and resolves `stop()` with the programmed result. Structurally
 * different from the browser fakes because it drives a process controller.
 */
function fakeAgentFactory(result) {
  const launches = [];
  const starts = [];
  const stops = [];
  return {
    launches,
    starts,
    stops,
    agent(options) {
      launches.push(options);
      return {
        async start(options) {
          starts.push(options);
        },
        async stop(options) {
          stops.push(options);
          return typeof result === 'function' ? result() : result;
        },
      };
    },
  };
}

const successResult = {
  exitCode: 0,
  output: { plain: 'the answer' },
  metadata: { success: true },
};

describe('createAgentCommanderAsker validation', () => {
  it('requires an agent factory', () => {
    expect(() => createAgentCommanderAsker({ tool: 'claude' })).toThrow(
      /agentFactory must be a function/
    );
    expect(() =>
      createAgentCommanderAsker({ agentFactory: 'x', tool: 'claude' })
    ).toThrow(/agentFactory must be a function/);
  });

  it('requires a tool name', () => {
    const factory = fakeAgentFactory(successResult);
    expect(() =>
      createAgentCommanderAsker({ agentFactory: factory.agent })
    ).toThrow(/tool must be a non-empty string/);
    expect(() =>
      createAgentCommanderAsker({ agentFactory: factory.agent, tool: '' })
    ).toThrow(/tool must be a non-empty string/);
  });

  it('requires object launch and start options', () => {
    const factory = fakeAgentFactory(successResult);
    expect(() =>
      createAgentCommanderAsker({
        agentFactory: factory.agent,
        tool: 'claude',
        launchOptions: [],
      })
    ).toThrow(/launchOptions must be an object/);
    expect(() =>
      createAgentCommanderAsker({
        agentFactory: factory.agent,
        tool: 'claude',
        startOptions: 'x',
      })
    ).toThrow(/startOptions must be an object/);
  });
});

describe('createAgentCommanderAsker ask flow', () => {
  it('starts a detached run and returns the plain output', async () => {
    const factory = fakeAgentFactory(successResult);
    const session = createAgentCommanderAsker({
      agentFactory: factory.agent,
      tool: 'claude',
      workingDirectory: '/tmp/project',
      launchOptions: { model: 'sonnet' },
      startOptions: { timeoutMs: 30000 },
    });
    const answer = await session.ask('plan the change');
    expect(answer).toBe('the answer');

    expect(factory.launches.length).toBe(1);
    expect(factory.launches[0].tool).toBe('claude');
    expect(factory.launches[0].workingDirectory).toBe('/tmp/project');
    expect(factory.launches[0].prompt).toBe('plan the change');
    expect(factory.launches[0].handleSignals).toBe(false);
    expect(factory.launches[0].model).toBe('sonnet');
    expect(factory.starts.length).toBe(1);
    expect(factory.starts[0]).toEqual({
      attached: false,
      timeoutMs: 30000,
    });
  });

  it('lets launch options override the signal default', async () => {
    const factory = fakeAgentFactory(successResult);
    const session = createAgentCommanderAsker({
      agentFactory: factory.agent,
      tool: 'codex',
      launchOptions: { handleSignals: true },
    });
    await session.ask('hi');
    expect(factory.launches[0].handleSignals).toBe(true);
  });

  it('accepts a string output', async () => {
    const factory = fakeAgentFactory({ exitCode: 0, output: 'plain text' });
    const session = createAgentCommanderAsker({
      agentFactory: factory.agent,
      tool: 'qwen',
    });
    expect(await session.ask('hi')).toBe('plain text');
  });

  it('fails with a ProviderError on a non-zero exit code', async () => {
    const factory = fakeAgentFactory({
      exitCode: 1,
      output: { plain: 'stack trace' },
    });
    const session = createAgentCommanderAsker({
      agentFactory: factory.agent,
      tool: 'claude',
    });
    let error;
    try {
      await session.ask('hi');
    } catch (caught) {
      error = caught;
    }
    expect(error instanceof ProviderError).toBe(true);
    expect(error.code).toBe('agent_error');
    expect(error.retryable).toBe(false);
    expect(error.provider).toBe('agent-claude');
    expect(error.message).toContain('exit code 1');
    expect(error.body).toContain('stack trace');
  });

  it('reports the error type when the run timed out', async () => {
    const factory = fakeAgentFactory({
      exitCode: null,
      errorType: 'timeout',
      output: { plain: '' },
    });
    const session = createAgentCommanderAsker({
      agentFactory: factory.agent,
      tool: 'codex',
    });
    let message = '';
    try {
      await session.ask('hi');
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain('timeout');
    expect(message).toContain('unknown');
  });

  it('fails when the run produces no output', async () => {
    const factory = fakeAgentFactory({ exitCode: 0, output: { plain: '  ' } });
    const session = createAgentCommanderAsker({
      agentFactory: factory.agent,
      tool: 'gemini',
    });
    let error;
    try {
      await session.ask('hi');
    } catch (caught) {
      error = caught;
    }
    expect(error instanceof ProviderError).toBe(true);
    expect(error.code).toBe('agent_empty_answer');
  });

  it('fails when stop resolves without a result', async () => {
    const factory = fakeAgentFactory(undefined);
    const session = createAgentCommanderAsker({
      agentFactory: factory.agent,
      tool: 'opencode',
    });
    let error;
    try {
      await session.ask('hi');
    } catch (caught) {
      error = caught;
    }
    expect(error instanceof ProviderError).toBe(true);
    expect(error.message).toContain('unknown');
  });

  it('throws on an empty prompt', async () => {
    const factory = fakeAgentFactory(successResult);
    const session = createAgentCommanderAsker({
      agentFactory: factory.agent,
      tool: 'claude',
    });
    let message = '';
    try {
      await session.ask('   ');
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain('non-empty string');
    expect(factory.launches.length).toBe(0);
  });
});

describe('launchAgentSession', () => {
  it('uses an injected factory without importing agent-commander', async () => {
    const factory = fakeAgentFactory(successResult);
    const session = await launchAgentSession({
      agentFactory: factory.agent,
      tool: 'claude',
    });
    expect(await session.ask('hi')).toBe('the answer');
    expect(factory.launches[0].tool).toBe('claude');
  });
});

describe('createAgentProvider', () => {
  it('serves the tool name as the default model', async () => {
    const factory = fakeAgentFactory(successResult);
    const provider = await createAgentProvider({
      tool: 'claude',
      agentFactory: factory.agent,
    });
    expect(provider.name).toBe('agent-claude');
    expect(provider.models).toEqual(['claude']);
  });

  it('answers chat completions with the joined history', async () => {
    const factory = fakeAgentFactory(successResult);
    const provider = await createAgentProvider({
      tool: 'claude',
      workingDirectory: '/tmp/project',
      agentFactory: factory.agent,
    });
    const result = await provider.chatCompletion({
      messages: [
        { role: 'user', content: 'hello' },
        { role: 'user', content: 'what is 2+2?' },
      ],
    });
    expect(result.content).toBe('the answer');
    expect(factory.launches[0].prompt).toBe('hello\n\nwhat is 2+2?');
    expect(factory.launches[0].workingDirectory).toBe('/tmp/project');
  });

  it('honors an explicit name and model list', async () => {
    const factory = fakeAgentFactory(successResult);
    const provider = await createAgentProvider({
      name: 'my-agent',
      tool: 'codex',
      models: ['codex-fast'],
      agentFactory: factory.agent,
    });
    expect(provider.name).toBe('my-agent');
    expect(provider.models).toEqual(['codex-fast']);
  });

  it('labels the empty-prompt error with the agent source', async () => {
    const factory = fakeAgentFactory(successResult);
    const provider = await createAgentProvider({
      tool: 'claude',
      agentFactory: factory.agent,
    });
    let message = '';
    try {
      await provider.chatCompletion({ messages: [] });
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain('agent provider received an empty prompt');
  });

  it('streams the answer as a single chunk', async () => {
    const factory = fakeAgentFactory(successResult);
    const provider = await createAgentProvider({
      tool: 'claude',
      agentFactory: factory.agent,
    });
    const chunks = [];
    for await (const chunk of provider.chatCompletionStream({
      messages: [{ role: 'user', content: 'hi' }],
    })) {
      chunks.push(chunk);
    }
    expect(chunks[0].contentDelta).toBe('the answer');
    expect(chunks[chunks.length - 1].finishReason).toBe('stop');
  });
});
