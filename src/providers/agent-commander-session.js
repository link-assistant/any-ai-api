/**
 * agent-commander session: serves chat completions by driving agent CLIs
 * (Claude Code, Codex, OpenCode, Qwen Code, Gemini CLI, and
 * @link-assistant/agent) through agent-commander, so agents that offer
 * generous native access but no OpenAI-compatible API can answer through
 * this gateway.
 *
 * agent-commander is an optional dependency, imported lazily inside
 * `launchAgentSession` (the specifier is held in a variable so bundlers
 * cannot analyze the import); `createAgentCommanderAsker` takes an injected
 * factory so the flow is unit-testable without the package installed.
 *
 * Each request starts a fresh agent run with the full message history joined
 * into the prompt (the web-access provider composes it), collects the run's
 * plain output, and returns it as the assistant message. Runs are detached
 * from the host's stdio (`attached: false`) and do not steal SIGINT/SIGTERM
 * (`handleSignals: false`) — the gateway owns shutdown. Launch options pass
 * through to agent-commander (`launchOptions`, `startOptions`).
 *
 * Fair-use notice: agent CLIs authenticate with the user's own accounts and
 * quotas; driving them through an API can exceed a provider's terms of
 * service. Keep request volumes low, and prefer official API access whenever
 * a key or free tier is available.
 */

import { ProviderError, truncate } from './errors.js';
import { createWebAccessProvider } from './web-access.js';

/**
 * Create an `ask` function that drives an agent CLI through an injected
 * agent-commander factory. The factory is the `agent` export of
 * agent-commander; it is injected here so the flow can be tested without the
 * package installed.
 *
 * @param {object} options
 * @param {(options: object) => { start: (options?: object) => Promise<unknown>, stop: (options?: object) => Promise<object> }} options.agentFactory - agent-commander `agent` factory (or a test double)
 * @param {string} options.tool - Agent tool name: 'claude', 'codex', 'opencode', 'qwen', 'gemini', or 'agent'
 * @param {string} [options.workingDirectory] - Directory the agent runs in
 * @param {object} [options.launchOptions] - Merged into the agent() launch options (model, readOnly, liveInput, ...)
 * @param {object} [options.startOptions] - Merged into controller.start() options (timeoutMs, closeTimeoutMs, ...)
 * @returns {{ ask: (prompt: string) => Promise<string> }} Session with an `ask` function
 */
export function createAgentCommanderAsker({
  agentFactory,
  tool,
  workingDirectory,
  launchOptions = {},
  startOptions = {},
} = {}) {
  if (typeof agentFactory !== 'function') {
    throw new TypeError('agentFactory must be a function');
  }
  if (typeof tool !== 'string' || tool === '') {
    throw new TypeError('tool must be a non-empty string');
  }
  if (
    launchOptions === null ||
    typeof launchOptions !== 'object' ||
    Array.isArray(launchOptions)
  ) {
    throw new TypeError('launchOptions must be an object');
  }
  if (
    startOptions === null ||
    typeof startOptions !== 'object' ||
    Array.isArray(startOptions)
  ) {
    throw new TypeError('startOptions must be an object');
  }
  const provider = `agent-${tool}`;

  function readRunOutput(result) {
    if (result === null || result === undefined) {
      return '';
    }
    if (typeof result.output === 'string') {
      return result.output;
    }
    if (result.output && typeof result.output.plain === 'string') {
      return result.output.plain;
    }
    return '';
  }

  async function ask(prompt) {
    if (typeof prompt !== 'string' || prompt.trim() === '') {
      throw new TypeError('prompt must be a non-empty string');
    }
    const controller = agentFactory({
      tool,
      workingDirectory,
      prompt,
      // The gateway owns shutdown: agent runs must not re-raise signals.
      handleSignals: false,
      ...launchOptions,
    });
    await controller.start({ attached: false, ...startOptions });
    const result = await controller.stop();
    const output = readRunOutput(result);
    const errorType = result?.errorType;
    const failed = !result || result.exitCode !== 0 || Boolean(errorType);
    if (failed) {
      throw new ProviderError(
        `agent "${tool}" run failed${errorType ? ` (${errorType})` : ''} with exit code ${result?.exitCode ?? 'unknown'}`,
        {
          provider,
          code: 'agent_error',
          retryable: false,
          body: truncate(output),
        }
      );
    }
    if (output.trim() === '') {
      throw new ProviderError(`agent "${tool}" returned an empty answer`, {
        provider,
        code: 'agent_empty_answer',
        retryable: false,
      });
    }
    return output;
  }

  return { ask };
}

/**
 * Launch an agent-commander session. `agent-commander` is imported lazily,
 * so the rest of the library works without it installed. Pass `agentFactory`
 * to use a test double or an already-loaded module.
 *
 * @param {object} [options]
 * @param {string} options.tool - Agent tool name
 * @param {string} [options.workingDirectory] - Directory the agent runs in
 * @param {object} [options.launchOptions] - Merged into the agent() launch options
 * @param {object} [options.startOptions] - Merged into controller.start() options
 * @param {Function} [options.agentFactory] - agent-commander `agent` factory override
 * @returns {Promise<object>} Session: `{ ask }`
 */
export async function launchAgentSession(options = {}) {
  const { agentFactory, ...rest } = options;
  if (typeof agentFactory === 'function') {
    return createAgentCommanderAsker({ agentFactory, ...rest });
  }
  // The specifier is held in a variable so bundlers cannot analyze the
  // dynamic import: agent-commander is an optional dependency, and a static
  // specifier would make bundlers fail to build any app that imports this
  // module without the package installed.
  const specifier = 'agent-commander';
  const module = await import(specifier);
  return createAgentCommanderAsker({ agentFactory: module.agent, ...rest });
}

/**
 * Create a chat-completions provider backed by an agent CLI. The provider
 * serves the tool name as its default model (for example `model: 'claude'`),
 * so registry routing works without extra aliases.
 *
 * @param {object} [options]
 * @param {string} [options.name] - Provider name (default `agent-<tool>`)
 * @param {string} options.tool - Agent tool name: 'claude', 'codex', 'opencode', 'qwen', 'gemini', or 'agent'
 * @param {string[]} [options.models] - Model identifiers to serve (default [tool])
 * @param {string} [options.workingDirectory] - Directory the agent runs in
 * @param {object} [options.launchOptions] - Merged into the agent() launch options
 * @param {object} [options.startOptions] - Merged into controller.start() options
 * @param {Function} [options.agentFactory] - agent-commander `agent` factory override (tests)
 * @returns {Promise<object>} Provider that fulfills chat completions via an agent run
 */
export async function createAgentProvider({
  name,
  tool,
  models,
  workingDirectory,
  launchOptions,
  startOptions,
  agentFactory,
} = {}) {
  const session = await launchAgentSession({
    tool,
    workingDirectory,
    launchOptions,
    startOptions,
    agentFactory,
  });
  return createWebAccessProvider({
    name: name ?? `agent-${tool}`,
    models: models ?? [tool],
    ask: session.ask,
    sourceLabel: 'agent',
  });
}
