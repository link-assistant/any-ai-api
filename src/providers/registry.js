/**
 * Provider registry: keeps AI providers addressable by name, resolves model
 * identifiers to providers, and caches upstream model discovery.
 *
 * Routing supports the conventions users know from LiteLLM and similar
 * gateways: `provider/model` prefixes, aliases, wildcard providers, a default
 * provider, and fallback chains. Discovery results are cached so a completion
 * does not trigger a `/models` request to every upstream.
 */

const DEFAULT_MODELS_CACHE_TTL_MS = 5 * 60 * 1000;

function assertValidProvider(provider) {
  if (!provider || typeof provider !== 'object') {
    throw new TypeError('provider must be an object');
  }
  if (typeof provider.name !== 'string' || provider.name === '') {
    throw new TypeError('provider.name must be a non-empty string');
  }
  if (typeof provider.chatCompletion !== 'function') {
    throw new TypeError('provider.chatCompletion must be a function');
  }
}

function normalizeModels(models) {
  if (!Array.isArray(models)) {
    return [];
  }
  return models.filter((id) => typeof id === 'string' && id !== '');
}

function expandAlias(modelId, aliases, seen = new Set()) {
  let current = modelId;
  while (
    aliases &&
    Object.prototype.hasOwnProperty.call(aliases, current) &&
    !seen.has(current)
  ) {
    seen.add(current);
    current = aliases[current];
    if (typeof current !== 'string') {
      return modelId;
    }
  }
  return current;
}

/**
 * Create a registry of AI providers. Registering a provider whose name is
 * already present replaces the previous entry.
 *
 * @param {object[]} [providers] - Providers to register immediately
 * @param {object} [options]
 * @param {Record<string,string>} [options.aliases] - Friendly model aliases
 * @param {string} [options.defaultProvider] - Provider for unknown models
 * @param {Record<string,string[]>} [options.fallbacks] - Fallback targets per
 *   model, with `*` as the catch-all key
 * @param {number} [options.modelsCacheTtlMs] - Discovery cache TTL
 * @returns {object} Registry
 */
export function createProviderRegistry(providers = [], options = {}) {
  const byName = new Map();
  const cache = new Map();
  const aliases = { ...(options.aliases ?? {}) };
  const fallbacks = { ...(options.fallbacks ?? {}) };
  const defaultProvider = options.defaultProvider;
  const modelsCacheTtlMs =
    options.modelsCacheTtlMs ?? DEFAULT_MODELS_CACHE_TTL_MS;

  const register = (provider) => {
    assertValidProvider(provider);
    byName.set(provider.name, provider);
    cache.delete(provider.name);
    return provider;
  };

  for (const provider of providers) {
    register(provider);
  }

  const modelsFor = async (provider, { refresh = false } = {}) => {
    if (Array.isArray(provider.models)) {
      return normalizeModels(provider.models);
    }
    if (typeof provider.listModels !== 'function') {
      return [];
    }
    const cached = cache.get(provider.name);
    if (!refresh && cached && cached.expiresAt > Date.now()) {
      return cached.models;
    }
    const models = normalizeModels(await provider.listModels());
    cache.set(provider.name, {
      models,
      expiresAt: Date.now() + modelsCacheTtlMs,
    });
    return models;
  };

  const safeModelsFor = async (provider, optionsForModels) => {
    try {
      return await modelsFor(provider, optionsForModels);
    } catch {
      return [];
    }
  };

  return {
    register,
    get: (name) => byName.get(name) ?? null,
    list: () => [...byName.values()],
    aliases,
    defaultProvider,
    fallbacks,
    modelsCacheTtlMs,
    modelsFor,
    safeModelsFor,
    clearModelCache: (name) => {
      if (name === undefined) {
        cache.clear();
      } else {
        cache.delete(name);
      }
    },
  };
}

/**
 * List the model identifiers a provider serves. Providers either declare a
 * static `models` array or expose an async `listModels()` discovery method.
 *
 * @param {object} provider - Registered provider
 * @returns {Promise<string[]>} Model identifiers the provider serves
 */
export async function listProviderModels(provider) {
  if (Array.isArray(provider.models)) {
    return normalizeModels(provider.models);
  }
  if (typeof provider.listModels === 'function') {
    return normalizeModels(await provider.listModels());
  }
  return [];
}

function modelsOf(registry, provider) {
  if (registry && typeof registry.safeModelsFor === 'function') {
    return registry.safeModelsFor(provider);
  }
  return listProviderModels(provider);
}

function prefixRoute(registry, modelId, requestedModel) {
  const slash = modelId.indexOf('/');
  if (slash <= 0) {
    return null;
  }
  const provider = registry.get(modelId.slice(0, slash));
  const model = modelId.slice(slash + 1);
  if (!provider || model === '') {
    return null;
  }
  return { provider, model, requestedModel, prefixed: true };
}

async function exactRoute(registry, modelId, requestedModel) {
  for (const provider of registry.list()) {
    const models = await modelsOf(registry, provider);
    if (models.includes(modelId)) {
      return { provider, model: modelId, requestedModel, prefixed: false };
    }
  }
  return null;
}

function wildcardRoute(registry, modelId, requestedModel) {
  const providers = registry.list();
  const wildcard = providers.find(
    (provider) =>
      Array.isArray(provider.models) && provider.models.includes('*')
  );
  if (wildcard) {
    return {
      provider: wildcard,
      model: modelId,
      requestedModel,
      prefixed: false,
    };
  }
  if (providers.length === 1 && providers[0].allowUnknownModels) {
    return {
      provider: providers[0],
      model: modelId,
      requestedModel,
      prefixed: false,
    };
  }
  return null;
}

/**
 * Resolve a model to `{ provider, model }`. Resolution order:
 * alias, `provider/model` prefix, exact model match, wildcard provider,
 * default provider.
 *
 * @param {object} registry - Registry created by createProviderRegistry
 * @param {string} modelId - Requested model identifier
 * @param {object} [options]
 * @param {Record<string,string>} [options.aliases] - Alias overrides
 * @returns {Promise<{provider: object, model: string}|null>} Route or null
 */
export async function resolveModelRoute(registry, modelId, options = {}) {
  if (typeof modelId !== 'string' || modelId === '') {
    return null;
  }
  const aliases = options.aliases ?? registry.aliases ?? {};
  const resolved = expandAlias(modelId, aliases);
  const prefixed = prefixRoute(registry, resolved, modelId);
  if (prefixed) {
    return prefixed;
  }
  const exact = await exactRoute(registry, resolved, modelId);
  if (exact) {
    return exact;
  }
  const wildcard = await wildcardRoute(registry, resolved, modelId);
  if (wildcard) {
    return wildcard;
  }
  const provider = registry.defaultProvider
    ? registry.get(registry.defaultProvider)
    : null;
  if (provider) {
    return {
      provider,
      model: resolved,
      requestedModel: modelId,
      prefixed: false,
    };
  }
  return null;
}

/**
 * Resolve the provider that serves `modelId`, or null when none does.
 *
 * @param {object} registry - Registry created by createProviderRegistry
 * @param {string} modelId - Requested model identifier
 * @returns {Promise<object|null>} Matching provider or null
 */
export async function resolveModelProvider(registry, modelId) {
  const route = await resolveModelRoute(registry, modelId);
  return route?.provider ?? null;
}

function fallbackTargets(registry, modelId, options) {
  const chains = options.fallbacks ?? registry.fallbacks ?? {};
  if (Array.isArray(chains[modelId])) {
    return chains[modelId];
  }
  if (Array.isArray(chains['*'])) {
    return chains['*'];
  }
  return [];
}

/**
 * Resolve every route that may serve a model: the primary route followed by
 * the configured fallback chain, deduplicated.
 *
 * @param {object} registry - Registry created by createProviderRegistry
 * @param {string} modelId - Requested model identifier
 * @param {object} [options]
 * @param {Record<string,string[]>} [options.fallbacks] - Fallback overrides
 * @returns {Promise<Array<{provider: object, model: string}>>} Candidate routes
 */
export async function resolveModelCandidates(registry, modelId, options = {}) {
  const candidates = [];
  const seen = new Set();
  const add = (route) => {
    if (!route) {
      return;
    }
    const key = `${route.provider.name}\u0000${route.model}`;
    if (!seen.has(key)) {
      seen.add(key);
      candidates.push(route);
    }
  };
  add(await resolveModelRoute(registry, modelId, options));
  for (const target of fallbackTargets(registry, modelId, options)) {
    if (typeof target !== 'string' || target === modelId) {
      continue;
    }
    add(await resolveModelRoute(registry, target, options));
  }
  return candidates;
}

/**
 * List every model served by every provider, deduplicated by model id.
 * A failing provider is skipped so healthy providers still list their models.
 *
 * @param {object} registry - Registry created by createProviderRegistry
 * @returns {Promise<Array<{id: string, provider: string}>>} Model records
 */
export async function listModels(registry) {
  const seen = new Set();
  const models = [];
  for (const provider of registry.list()) {
    const providerModels = await modelsOf(registry, provider);
    for (const id of providerModels) {
      if (id === '*' || seen.has(id)) {
        continue;
      }
      seen.add(id);
      models.push({ id, provider: provider.name });
    }
  }
  return models;
}
