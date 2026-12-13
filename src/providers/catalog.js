/**
 * Provider catalog and environment bootstrap.
 *
 * Presets capture the base URL, auth style, credential variable, and native
 * protocol for the best-known AI providers. `createProvidersFromEnv()` builds
 * one provider for every credential present in the environment, so a user can
 * start the gateway with `OPENAI_API_KEY=... ANTHROPIC_API_KEY=...` and no
 * hand-written configuration.
 *
 * Local providers are opt-in: they have no credential to detect, so enabling
 * them by default would add unreachable models to every `/v1/models` call.
 * Web-access providers are never auto-created; they need a browser session.
 */

import { createOpenAiCompatibleProvider } from './openai-compatible.js';
import { createAnthropicProvider } from './anthropic.js';
import { createGoogleProvider } from './google.js';
import { createAzureOpenAiProvider } from './azure-openai.js';

const TRUE_VALUES = new Set(['1', 'true', 'yes', 'on']);

/**
 * Provider definitions. Keep `id` stable: it is the `provider/model` prefix
 * users type and the registry key.
 */
export const PROVIDER_CATALOG = [
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'openai',
    env: ['OPENAI_API_KEY'],
    baseUrl: 'https://api.openai.com/v1',
    maxTokensField: 'max_completion_tokens',
    docs: 'https://platform.openai.com/docs/api-reference',
    freeTier: false,
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    kind: 'anthropic',
    env: ['ANTHROPIC_API_KEY'],
    baseUrl: 'https://api.anthropic.com/v1',
    docs: 'https://docs.anthropic.com/en/api/messages',
    freeTier: false,
  },
  {
    id: 'google',
    label: 'Google Gemini',
    kind: 'google',
    env: ['GOOGLE_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY'],
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    docs: 'https://ai.google.dev/gemini-api/docs',
    freeTier: true,
  },
  {
    id: 'azure',
    label: 'Azure OpenAI',
    kind: 'azure',
    env: ['AZURE_OPENAI_API_KEY'],
    requires: ['AZURE_OPENAI_ENDPOINT', 'AZURE_OPENAI_RESOURCE_NAME'],
    baseUrl: 'https://{resource}.openai.azure.com',
    docs: 'https://learn.microsoft.com/azure/ai-services/openai/reference',
    freeTier: false,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    kind: 'openai',
    env: ['DEEPSEEK_API_KEY'],
    baseUrl: 'https://api.deepseek.com/v1',
    docs: 'https://api-docs.deepseek.com',
    freeTier: true,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    kind: 'openai',
    env: ['OPENROUTER_API_KEY'],
    baseUrl: 'https://openrouter.ai/api/v1',
    docs: 'https://openrouter.ai/docs',
    freeTier: true,
  },
  {
    id: 'groq',
    label: 'Groq',
    kind: 'openai',
    env: ['GROQ_API_KEY'],
    baseUrl: 'https://api.groq.com/openai/v1',
    docs: 'https://console.groq.com/docs',
    freeTier: true,
  },
  {
    id: 'mistral',
    label: 'Mistral AI',
    kind: 'openai',
    env: ['MISTRAL_API_KEY'],
    baseUrl: 'https://api.mistral.ai/v1',
    docs: 'https://docs.mistral.ai',
    freeTier: true,
  },
  {
    id: 'xai',
    label: 'xAI Grok',
    kind: 'openai',
    env: ['XAI_API_KEY', 'GROK_API_KEY'],
    baseUrl: 'https://api.x.ai/v1',
    docs: 'https://docs.x.ai',
    freeTier: false,
  },
  {
    id: 'together',
    label: 'Together AI',
    kind: 'openai',
    env: ['TOGETHER_API_KEY'],
    baseUrl: 'https://api.together.xyz/v1',
    docs: 'https://docs.together.ai',
    freeTier: true,
  },
  {
    id: 'fireworks',
    label: 'Fireworks AI',
    kind: 'openai',
    env: ['FIREWORKS_API_KEY'],
    baseUrl: 'https://api.fireworks.ai/inference/v1',
    docs: 'https://docs.fireworks.ai',
    freeTier: true,
  },
  {
    id: 'perplexity',
    label: 'Perplexity',
    kind: 'openai',
    env: ['PERPLEXITY_API_KEY'],
    baseUrl: 'https://api.perplexity.ai',
    docs: 'https://docs.perplexity.ai',
    freeTier: false,
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    kind: 'openai',
    env: ['CEREBRAS_API_KEY'],
    baseUrl: 'https://api.cerebras.ai/v1',
    docs: 'https://inference-docs.cerebras.ai',
    freeTier: true,
  },
  {
    id: 'sambanova',
    label: 'SambaNova',
    kind: 'openai',
    env: ['SAMBANOVA_API_KEY'],
    baseUrl: 'https://api.sambanova.ai/v1',
    docs: 'https://docs.sambanova.ai',
    freeTier: true,
  },
  {
    id: 'nebius',
    label: 'Nebius AI Studio',
    kind: 'openai',
    env: ['NEBIUS_API_KEY'],
    baseUrl: 'https://api.studio.nebius.com/v1',
    docs: 'https://docs.nebius.com',
    freeTier: true,
  },
  {
    id: 'hyperbolic',
    label: 'Hyperbolic',
    kind: 'openai',
    env: ['HYPERBOLIC_API_KEY'],
    baseUrl: 'https://api.hyperbolic.xyz/v1',
    docs: 'https://docs.hyperbolic.xyz',
    freeTier: true,
  },
  {
    id: 'novita',
    label: 'Novita AI',
    kind: 'openai',
    env: ['NOVITA_API_KEY'],
    baseUrl: 'https://api.novita.ai/v3/openai',
    docs: 'https://novita.ai/docs',
    freeTier: true,
  },
  {
    id: 'chutes',
    label: 'Chutes',
    kind: 'openai',
    env: ['CHUTES_API_KEY'],
    baseUrl: 'https://llm.chutes.ai/v1',
    docs: 'https://docs.chutes.ai',
    freeTier: true,
  },
  {
    id: 'github-models',
    label: 'GitHub Models',
    kind: 'openai',
    env: ['GITHUB_TOKEN', 'GH_TOKEN'],
    baseUrl: 'https://models.github.ai/inference',
    docs: 'https://docs.github.com/en/github-models',
    freeTier: true,
  },
  {
    id: 'huggingface',
    label: 'Hugging Face Inference',
    kind: 'openai',
    env: ['HF_TOKEN', 'HUGGINGFACE_API_KEY'],
    baseUrl: 'https://router.huggingface.co/v1',
    docs: 'https://huggingface.co/docs/inference-providers',
    freeTier: true,
  },
  {
    id: 'cohere',
    label: 'Cohere',
    kind: 'openai',
    env: ['COHERE_API_KEY'],
    baseUrl: 'https://api.cohere.com/compatibility/v1',
    docs: 'https://docs.cohere.com/docs/compatibility-api',
    freeTier: true,
  },
  {
    id: 'moonshot',
    label: 'Moonshot Kimi',
    kind: 'openai',
    env: ['MOONSHOT_API_KEY'],
    baseUrl: 'https://api.moonshot.ai/v1',
    docs: 'https://platform.moonshot.ai/docs',
    freeTier: true,
  },
  {
    id: 'zhipu',
    label: 'Zhipu GLM',
    kind: 'openai',
    env: ['ZHIPU_API_KEY'],
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    docs: 'https://docs.bigmodel.cn',
    freeTier: true,
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    kind: 'openai',
    env: ['MINIMAX_API_KEY'],
    baseUrl: 'https://api.minimax.io/v1',
    docs: 'https://platform.minimax.io/docs',
    freeTier: true,
  },
  {
    id: 'dashscope',
    label: 'Alibaba Qwen (DashScope)',
    kind: 'openai',
    env: ['DASHSCOPE_API_KEY'],
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    docs: 'https://help.aliyun.com/zh/model-studio',
    freeTier: true,
  },
  {
    id: 'siliconflow',
    label: 'SiliconFlow',
    kind: 'openai',
    env: ['SILICONFLOW_API_KEY'],
    baseUrl: 'https://api.siliconflow.cn/v1',
    docs: 'https://docs.siliconflow.cn',
    freeTier: true,
  },
  {
    id: 'volcengine',
    label: 'Volcengine Ark (Doubao)',
    kind: 'openai',
    env: ['ARK_API_KEY', 'VOLCENGINE_API_KEY'],
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    docs: 'https://www.volcengine.com/docs/82379',
    freeTier: true,
  },
  {
    id: 'baidu',
    label: 'Baidu Qianfan',
    kind: 'openai',
    env: ['QIANFAN_API_KEY', 'BAIDU_API_KEY'],
    baseUrl: 'https://qianfan.baidubce.com/v2',
    docs: 'https://cloud.baidu.com/doc/qianfan/index.html',
    freeTier: true,
  },
  {
    id: 'nvidia',
    label: 'NVIDIA NIM',
    kind: 'openai',
    env: ['NVIDIA_API_KEY'],
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    docs: 'https://docs.nvidia.com/nim',
    freeTier: true,
  },
  {
    id: 'upstage',
    label: 'Upstage Solar',
    kind: 'openai',
    env: ['UPSTAGE_API_KEY'],
    baseUrl: 'https://api.upstage.ai/v1/solar',
    docs: 'https://developers.upstage.ai',
    freeTier: true,
  },
  {
    id: 'ai21',
    label: 'AI21 Labs',
    kind: 'openai',
    env: ['AI21_API_KEY'],
    baseUrl: 'https://api.ai21.com/studio/v1',
    docs: 'https://docs.ai21.com',
    freeTier: true,
  },
  {
    id: 'scaleway',
    label: 'Scaleway Generative APIs',
    kind: 'openai',
    env: ['SCALEWAY_API_KEY'],
    baseUrl: 'https://api.scaleway.ai/v1',
    docs: 'https://www.scaleway.com/en/docs/generative-apis',
    freeTier: true,
  },
  {
    id: 'cloudflare',
    label: 'Cloudflare Workers AI',
    kind: 'openai',
    env: ['CLOUDFLARE_API_TOKEN'],
    requires: ['CLOUDFLARE_ACCOUNT_ID'],
    baseUrl: 'https://api.cloudflare.com/client/v4/accounts/{accountId}/ai/v1',
    docs: 'https://developers.cloudflare.com/workers-ai',
    freeTier: true,
    buildBaseUrl: ({ env }) =>
      `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/ai/v1`,
  },
  {
    id: 'link-assistant',
    label: 'link-assistant router',
    kind: 'openai',
    env: ['LINK_ASSISTANT_TOKEN'],
    requires: ['LINK_ASSISTANT_BASE_URL'],
    baseUrl: 'https://{router}/api/services/openai/v1',
    docs: 'https://github.com/link-assistant',
    freeTier: true,
    buildBaseUrl: ({ env }) => {
      const base = String(env.LINK_ASSISTANT_BASE_URL).replace(/\/+$/, '');
      if (base.endsWith('/api/services/openai/v1')) {
        return base;
      }
      return `${base}/api/services/openai/v1`;
    },
  },
  {
    id: 'ollama',
    label: 'Ollama (local)',
    kind: 'openai',
    env: [],
    baseUrl: 'http://127.0.0.1:11434/v1',
    docs: 'https://docs.ollama.com/api/openai-compatibility',
    freeTier: true,
    local: true,
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (local)',
    kind: 'openai',
    env: [],
    baseUrl: 'http://127.0.0.1:1234/v1',
    docs: 'https://lmstudio.ai/docs/api/openai-api',
    freeTier: true,
    local: true,
  },
  {
    id: 'llamacpp',
    label: 'llama.cpp server (local)',
    kind: 'openai',
    env: [],
    baseUrl: 'http://127.0.0.1:8080/v1',
    docs: 'https://github.com/ggml-org/llama.cpp',
    freeTier: true,
    local: true,
  },
  {
    id: 'vllm',
    label: 'vLLM (local)',
    kind: 'openai',
    env: [],
    baseUrl: 'http://127.0.0.1:8000/v1',
    docs: 'https://docs.vllm.ai',
    freeTier: true,
    local: true,
  },
];

const BY_ID = new Map(PROVIDER_CATALOG.map((entry) => [entry.id, entry]));

function readFirst(env, names = []) {
  for (const name of names) {
    const value = env?.[name];
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }
  }
  return undefined;
}

function isEnabled(value) {
  return typeof value === 'string' && TRUE_VALUES.has(value.toLowerCase());
}

function catalogEntry(id) {
  const entry = BY_ID.get(id);
  if (!entry) {
    throw new TypeError(
      `Unknown provider "${id}". Known providers: ${[...BY_ID.keys()].join(', ')}`
    );
  }
  return entry;
}

function resolveBaseUrl(entry, { env, baseUrl }) {
  if (typeof baseUrl === 'string' && baseUrl !== '') {
    return baseUrl;
  }
  if (typeof entry.buildBaseUrl === 'function') {
    return entry.buildBaseUrl({ env });
  }
  return entry.baseUrl;
}

function openRouterHeaders(env) {
  const headers = {};
  if (readFirst(env, ['OPENROUTER_SITE_URL'])) {
    headers['http-referer'] = env.OPENROUTER_SITE_URL;
  }
  if (readFirst(env, ['OPENROUTER_APP_NAME'])) {
    headers['x-title'] = env.OPENROUTER_APP_NAME;
  }
  return headers;
}

function buildAzure(entry, options, env) {
  const apiKey = options.apiKey ?? readFirst(env, entry.env);
  const endpoint =
    options.endpoint ?? readFirst(env, ['AZURE_OPENAI_ENDPOINT']) ?? undefined;
  const resourceName =
    options.resourceName ?? readFirst(env, ['AZURE_OPENAI_RESOURCE_NAME']);
  if (!apiKey) {
    throw new TypeError(
      'Azure OpenAI requires AZURE_OPENAI_API_KEY or an explicit apiKey'
    );
  }
  return createAzureOpenAiProvider({
    name: entry.id,
    apiKey,
    endpoint,
    resourceName,
    apiVersion:
      options.apiVersion ?? readFirst(env, ['AZURE_OPENAI_API_VERSION']),
    deployments: options.deployments,
    models: options.models,
    fetch: options.fetch,
    timeoutMs: options.timeoutMs,
    retries: options.retries,
    headers: options.headers,
  });
}

/**
 * Create one catalog provider.
 *
 * @param {string} id - Catalog id
 * @param {object} [options]
 * @param {Record<string,string>} [options.env] - Environment to read
 * @param {string} [options.apiKey] - Explicit credential
 * @param {string} [options.baseUrl] - Explicit base URL
 * @param {string[]} [options.models] - Explicit model list
 * @param {object|string[]} [options.deployments] - Azure deployment mapping
 * @param {string} [options.endpoint] - Azure endpoint
 * @param {string} [options.resourceName] - Azure resource name
 * @param {string} [options.apiVersion] - Azure API version
 * @param {Record<string,string>} [options.headers] - Extra headers
 * @param {typeof fetch} [options.fetch] - fetch implementation
 * @param {number} [options.timeoutMs] - Per-request timeout
 * @param {number} [options.retries] - Transient-failure retries
 * @returns {object} Provider
 */
export function createProviderFromCatalog(id, options = {}) {
  const entry = catalogEntry(id);
  const env = options.env ?? globalThis.process?.env ?? {};
  if (entry.kind === 'azure') {
    return buildAzure(entry, options, env);
  }
  const apiKey = options.apiKey ?? readFirst(env, entry.env);
  const baseUrl = resolveBaseUrl(entry, { env, baseUrl: options.baseUrl });
  if (entry.kind === 'anthropic') {
    return createAnthropicProvider({
      name: entry.id,
      apiKey,
      baseUrl,
      models: options.models,
      fetch: options.fetch,
      timeoutMs: options.timeoutMs,
      retries: options.retries,
      headers: options.headers,
    });
  }
  if (entry.kind === 'google') {
    return createGoogleProvider({
      name: entry.id,
      apiKey,
      baseUrl,
      models: options.models,
      fetch: options.fetch,
      timeoutMs: options.timeoutMs,
      retries: options.retries,
      headers: options.headers,
    });
  }
  const extraHeaders = entry.id === 'openrouter' ? openRouterHeaders(env) : {};
  return createOpenAiCompatibleProvider({
    name: entry.id,
    baseUrl,
    apiKey,
    models: options.models,
    maxTokensField: entry.maxTokensField,
    fetch: options.fetch,
    timeoutMs: options.timeoutMs,
    retries: options.retries,
    headers: { ...extraHeaders, ...options.headers },
  });
}

function hasRequiredCredentials(entry, env) {
  if (readFirst(env, entry.env) === undefined) {
    return false;
  }
  if (!Array.isArray(entry.requires)) {
    return true;
  }
  return entry.requires.some((name) => readFirst(env, [name]) !== undefined);
}

function shouldIncludeProvider(entry, env, { includeLocal, only }) {
  if (only && !only.has(entry.id)) {
    return false;
  }
  if (entry.local) {
    return includeLocal;
  }
  return hasRequiredCredentials(entry, env);
}

/**
 * Build providers for every credential present in the environment.
 *
 * @param {Record<string,string>} [env] - Environment to read
 * @param {object} [options]
 * @param {typeof fetch} [options.fetch] - fetch implementation
 * @param {boolean} [options.includeLocal] - Include Ollama/LM Studio/etc.
 * @param {string[]} [options.only] - Restrict discovery to these catalog ids
 * @param {number} [options.timeoutMs] - Per-request timeout
 * @param {number} [options.retries] - Transient-failure retries
 * @returns {object[]} Providers ready for createProviderRegistry
 */
export function createProvidersFromEnv(env = {}, options = {}) {
  const includeLocal =
    options.includeLocal === true || isEnabled(env.ANY_AI_API_INCLUDE_LOCAL);
  const only = Array.isArray(options.only) ? new Set(options.only) : null;
  const providers = [];
  for (const entry of PROVIDER_CATALOG) {
    if (!shouldIncludeProvider(entry, env, { includeLocal, only })) {
      continue;
    }
    providers.push(
      createProviderFromCatalog(entry.id, {
        env,
        fetch: options.fetch,
        timeoutMs: options.timeoutMs,
        retries: options.retries,
      })
    );
  }
  return providers;
}

/**
 * Public catalog metadata for docs, CLIs, and UIs.
 *
 * @returns {object[]} Catalog entries without implementation details
 */
export function listProviderCatalog() {
  return PROVIDER_CATALOG.map((entry) => ({
    id: entry.id,
    label: entry.label,
    kind: entry.kind,
    env: [...entry.env],
    requires: entry.requires ? [...entry.requires] : [],
    baseUrl: entry.baseUrl,
    docs: entry.docs,
    freeTier: entry.freeTier,
    local: Boolean(entry.local),
  }));
}

/**
 * Look up one catalog entry by id.
 *
 * @param {string} id - Catalog id
 * @returns {object|undefined} Catalog entry
 */
export function findProviderCatalogEntry(id) {
  return BY_ID.get(id);
}
