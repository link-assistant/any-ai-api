import { describe, it, expect } from 'test-anywhere';

import { createAgentCommanderAsker } from '../src/index.js';

function createAgentStub(result = { exitCode: 0, output: { plain: 'done' } }) {
  const runOptions = [];
  const startOptions = [];
  const stopOptions = [];
  const agent = (options) => {
    runOptions.push(options);
    return {
      start: async (options) => {
        startOptions.push(options);
      },
      stop: async (options) => {
        stopOptions.push(options);
        return result;
      },
    };
  };
  return { agent, runOptions, startOptions, stopOptions };
}

describe('createAgentCommanderAsker', () => {
  it('requires an agent factory and a tool', () => {
    expect(() => createAgentCommanderAsker({ tool: 'claude' })).toThrow();
    expect(() => createAgentCommanderAsker({ agent: () => ({}) })).toThrow();
    expect(() =>
      createAgentCommanderAsker({ agent: () => ({}), tool: '' })
    ).toThrow();
  });

  it('runs one detached agent run per prompt and returns its output', async () => {
    const stub = createAgentStub({
      exitCode: 0,
      output: { plain: 'the answer' },
    });
    const session = createAgentCommanderAsker({
      agent: stub.agent,
      tool: 'claude',
    });
    expect(typeof session.ask).toBe('function');
    expect(await session.ask('do the thing')).toBe('the answer');
    expect(stub.runOptions).toEqual([
      { tool: 'claude', prompt: 'do the thing' },
    ]);
    expect(stub.startOptions).toEqual([{ attached: false }]);
    expect(stub.stopOptions).toEqual([{}]);
  });

  it('passes session options and omits unset ones', async () => {
    const stub = createAgentStub();
    const session = createAgentCommanderAsker({
      agent: stub.agent,
      tool: 'codex',
      workingDirectory: '/tmp/project',
      model: 'sonnet',
      readOnly: true,
      isolation: 'docker',
      timeoutMs: 5000,
      closeTimeoutMs: 2000,
    });
    await session.ask('prompt');
    expect(stub.runOptions).toEqual([
      {
        tool: 'codex',
        prompt: 'prompt',
        workingDirectory: '/tmp/project',
        model: 'sonnet',
        readOnly: true,
        isolation: 'docker',
      },
    ]);
    expect(stub.startOptions).toEqual([{ attached: false, timeoutMs: 5000 }]);
    expect(stub.stopOptions).toEqual([{ closeTimeoutMs: 2000 }]);
  });

  it('rejects empty prompts', async () => {
    const stub = createAgentStub();
    const session = createAgentCommanderAsker({
      agent: stub.agent,
      tool: 'claude',
    });
    let caught;
    try {
      await session.ask('   ');
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof TypeError).toBe(true);
    expect(stub.runOptions.length).toBe(0);
  });

  it('rejects controllers without start and stop', async () => {
    const session = createAgentCommanderAsker({
      agent: () => ({ start: async () => {} }),
      tool: 'claude',
    });
    let caught;
    try {
      await session.ask('prompt');
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof TypeError).toBe(true);
    expect(caught.message).toContain('start and stop');
  });

  it('accepts a bare-string output', async () => {
    const stub = createAgentStub({ exitCode: 0, output: 'plain text' });
    const session = createAgentCommanderAsker({
      agent: stub.agent,
      tool: 'claude',
    });
    expect(await session.ask('prompt')).toBe('plain text');
  });

  it('fails when the run produced no output', async () => {
    const stub = createAgentStub({
      exitCode: 1,
      errorType: 'timeout',
      output: { plain: '' },
    });
    const session = createAgentCommanderAsker({
      agent: stub.agent,
      tool: 'claude',
    });
    let caught;
    try {
      await session.ask('prompt');
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof Error).toBe(true);
    expect(caught.message).toContain('exitCode: 1');
    expect(caught.message).toContain('timeout');
  });
});
