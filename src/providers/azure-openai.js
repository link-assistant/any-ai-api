/**
 * Azure OpenAI provider.
 *
 * Azure serves the OpenAI protocol under a different route and auth scheme:
 * requests go to `/openai/deployments/{deployment}/...`, authentication uses
 * the `api-key` header, and every request carries an `api-version` query
 * parameter. Models are deployment names, so the model catalog comes from the
 * configured deployment map, and no `/models` endpoint is queried.
 */

import { createOpenAiCompatibleProvider } from './openai-compatible.js';

const DEFAULT_API_VERSION = '2024-10-21';

function normalizeEndpoint({ endpoint, resourceName }) {
  let base = endpoint;
  if (!base && typeof resourceName === 'string' && resourceName !== '') {
    base = `https://${resourceName}.openai.azure.com`;
  }
  if (typeof base !== 'string' || base.trim() === '') {
    throw new TypeError('endpoint or resourceName is required');
  }
  let root = base.trim();
  while (root.endsWith('/')) {
    root = root.slice(0, -1);
  }
  if (!root.endsWith('/openai')) {
    root = `${root}/openai`;
  }
  return `${root}/deployments`;
}

function deploymentMap(deployments) {
  if (Array.isArray(deployments)) {
    return Object.fromEntries(
      deployments.map((deployment) => [deployment, deployment])
    );
  }
  if (deployments && typeof deployments === 'object') {
    return { ...deployments };
  }
  return {};
}

/**
 * Create a provider backed by Azure OpenAI.
 *
 * @param {object} options
 * @param {string} options.apiKey - Azure OpenAI key (sent as `api-key`)
 * @param {string} [options.name] - Provider name (default `azure`)
 * @param {string} [options.endpoint] - Resource endpoint, e.g.
 *   `https://my-resource.openai.azure.com`
 * @param {string} [options.resourceName] - Resource name alternative to `endpoint`
 * @param {string} [options.apiVersion] - Azure API version
 * @param {Record<string,string>|string[]} [options.deployments] - Model to
 *   deployment mapping (or a list of deployments that map to themselves)
 * @param {string[]} [options.models] - Explicit model list
 * @param {typeof fetch} [options.fetch] - fetch implementation
 * @param {number} [options.timeoutMs] - Per-request timeout
 * @param {number} [options.retries] - Transient-failure retries
 * @param {Record<string,string>} [options.headers] - Extra request headers
 * @returns {object} Provider implementing the OpenAI-compatible interface
 */
export function createAzureOpenAiProvider({
  apiKey,
  name = 'azure',
  endpoint,
  resourceName,
  apiVersion = DEFAULT_API_VERSION,
  deployments,
  models,
  fetch,
  timeoutMs,
  retries,
  headers,
} = {}) {
  const baseUrl = normalizeEndpoint({ endpoint, resourceName });
  const map = deploymentMap(deployments);
  const modelList =
    Array.isArray(models) && models.length > 0 ? models : Object.keys(map);
  const deploymentFor = (model) => map[model] ?? model;
  return createOpenAiCompatibleProvider({
    name,
    baseUrl,
    apiKey,
    auth: 'api-key',
    query: { 'api-version': apiVersion },
    modelMap: deploymentFor,
    maxTokensField: 'max_tokens',
    modelsPath: null,
    ...(modelList.length > 0 ? { models: modelList } : {}),
    chatPath: (model) => `/${encodeURIComponent(model)}/chat/completions`,
    embeddingsPath: (model) => `/${encodeURIComponent(model)}/embeddings`,
    fetch,
    timeoutMs,
    retries,
    headers,
  });
}
