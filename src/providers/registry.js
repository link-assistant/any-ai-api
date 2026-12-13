/**
 * Provider registry: keeps AI providers addressable by name and resolves
 * model identifiers to the provider that serves them.
 */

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

/**
 * Create a registry of AI providers. Registering a provider whose name is
 * already present replaces the previous entry.
 *
 * @param {object[]} [providers] - Providers to register immediately
 * @returns {{ register: (provider: object) => object, get: (name: string) => object|null, list: () => object[] }}
 */
export function createProviderRegistry(providers = []) {
  const byName = new Map();

  const register = (provider) => {
    assertValidProvider(provider);
    byName.set(provider.name, provider);
    return provider;
  };

  for (const provider of providers) {
    register(provider);
  }

  return {
    register,
    get: (name) => byName.get(name) ?? null,
    list: () => [...byName.values()],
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
    return provider.models;
  }
  if (typeof provider.listModels === 'function') {
    return await provider.listModels();
  }
  return [];
}

/**
 * Resolve the provider that serves `modelId`, or null when none does.
 *
 * @param {object} registry - Registry created by createProviderRegistry
 * @param {string} modelId - Requested model identifier
 * @returns {Promise<object|null>} Matching provider or null
 */
export async function resolveModelProvider(registry, modelId) {
  for (const provider of registry.list()) {
    const models = await listProviderModels(provider);
    if (models.includes(modelId)) {
      return provider;
    }
  }
  return null;
}
