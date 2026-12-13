/**
 * agent-commander session: builds the `ask` function that serves chat
 * completions by running a CLI coding agent (Claude Code, Codex, OpenCode,
 * Qwen Code, Gemini CLI, or agent) through the agent-commander library.
 *
 * agent-commander is an optional dependency and is imported lazily inside
 * `launchAgentCommanderSession`, so this module loads and can be unit-tested
 * without it: `createAgentCommanderAsker` takes an injected agent factory.
 * The package also requires Node 22 or later while this library supports
 * Node 20, so the lazy import keeps the core runnable on older runtimes and
 * the integration strictly opt-in.
 *
 * Each prompt is one agent run: the controller starts detached
 * (`attached: false`), the run is collected with `stop`, and the agent's
 * plain-text output becomes the completion. Working directory, model, and
 * isolation are fixed per session so repeated prompts share the project
 * context.
 */

/**
 * Read the agent's text output from a run result. agent-commander reports
 * output as an object with a `plain` field; a bare string is accepted too.
 */
function outputTextOf(result) {
  const output = result && result.output;
  if (typeof output === 'string') {
    return output;
  }
  if (output && typeof output.plain === 'string') {
    return output.plain;
  }
  return '';
}

function omitUndefined(values) {
  const defined = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) {
      defined[key] = value;
    }
  }
  return defined;
}

/**
 * Create an `ask` function backed by an injected agent-commander factory.
 *
 * The factory is the `agent` function agent-commander exports; it is injected
 * here so the flow can be tested without the package installed. Every call
 * starts one detached agent run, waits for it to finish, and returns the
 * agent's text output.
 *
 * @param {object} options
 * @param {(options: object) => object} options.agent - agent-commander `agent` factory; returns a controller with start and stop
 * @param {string} options.tool - Agent tool name: 'claude', 'codex', 'opencode', 'qwen', 'gemini', or 'agent'
 * @param {string} [options.workingDirectory] - Project directory the agent runs in
 * @param {string} [options.model] - Model alias or exact id; omit to let the CLI choose
 * @param {boolean} [options.readOnly] - Enforce the tool's read-only planning mode
 * @param {string} [options.isolation] - Isolation mode: 'none', 'screen', or 'docker'
 * @param {number} [options.timeoutMs] - Overall deadline for one run
 * @param {number} [options.closeTimeoutMs] - Grace period when stopping a run that stays alive
 * @returns {{ ask: (prompt: string) => Promise<string> }} Session with an `ask` function
 */
export function createAgentCommanderAsker({
  agent,
  tool,
  workingDirectory,
  model,
  readOnly,
  isolation,
  timeoutMs,
  closeTimeoutMs,
} = {}) {
  if (typeof agent !== 'function') {
    throw new TypeError('agent must be the agent-commander agent factory');
  }
  if (typeof tool !== 'string' || tool === '') {
    throw new TypeError('tool must be a non-empty string');
  }

  const ask = async (prompt) => {
    if (typeof prompt !== 'string' || prompt.trim() === '') {
      throw new TypeError('prompt must be a non-empty string');
    }
    const controller = agent({
      tool,
      prompt,
      ...omitUndefined({ workingDirectory, model, readOnly, isolation }),
    });
    if (
      !controller ||
      typeof controller.start !== 'function' ||
      typeof controller.stop !== 'function'
    ) {
      throw new TypeError(
        'agent factory must return a controller with start and stop'
      );
    }
    await controller.start({
      attached: false,
      ...omitUndefined({ timeoutMs }),
    });
    const result = await controller.stop(omitUndefined({ closeTimeoutMs }));
    const content = outputTextOf(result);
    if (content.trim() !== '') {
      return content;
    }
    const exitCode = result ? result.exitCode : null;
    throw new Error(
      `agent run produced no output (exitCode: ${exitCode}, errorType: ${
        result && result.errorType ? result.errorType : 'unknown'
      })`
    );
  };

  return { ask };
}

/**
 * Launch a real agent session. This is the only place the optional
 * agent-commander dependency is required, imported lazily so the rest of the
 * library works without it installed.
 *
 * @param {object} [options] - Options passed to createAgentCommanderAsker (tool, workingDirectory, model, readOnly, isolation, timeoutMs, closeTimeoutMs)
 * @returns {Promise<{ ask: (prompt: string) => Promise<string> }>} Session with an `ask` function
 */
export async function launchAgentCommanderSession(options = {}) {
  // The specifier is held in a variable so bundlers cannot analyze the
  // dynamic import: agent-commander is an optional dependency, and a static
  // specifier would make bundlers (Vite/Rollup) fail to build any app that
  // imports this module without the package installed.
  const specifier = 'agent-commander';
  const agentCommander = await import(specifier);
  return createAgentCommanderAsker({
    agent: agentCommander.agent,
    ...options,
  });
}
