/**
 * Site descriptors for the web-access provider.
 *
 * A descriptor tells a browser session how to drive a specific chat page:
 * where to navigate, which composer to type into, how the prompt is
 * submitted, and which selector matches the assistant's answers. Sessions
 * accept a descriptor object directly, or the id of a descriptor shipped
 * here (`launchWebAccessSession({ site: 'alice' })`).
 *
 * Only descriptors that work without a login are shipped. Sites that
 * require an account (for example DeepSeek's website or Google AI Mode)
 * need a one-time inspection in the headed browser after a human completes
 * the login — see the README — because this package never bypasses logins
 * or CAPTCHAs.
 *
 * Terms-of-service notice: driving a provider's website without permission
 * can violate its terms of service and fair-use limits. Use only sites you
 * are allowed to automate, keep request volumes low, and prefer official API
 * access whenever a key or free tier is available.
 */

/**
 * Descriptors shipped with this package, keyed by the id a session accepts.
 * Each descriptor is verified against the live site when it ships; site
 * markup changes, so re-verify a descriptor when it stops working.
 */
export const SITE_DESCRIPTORS = Object.freeze({
  alice: Object.freeze({
    url: 'https://alice.yandex.ru/',
    composer: 'textarea.AliceInput-Textarea',
    submit: 'enter',
    answer: '.FuturisMarkdown',
  }),
});

/**
 * List the ids of the shipped descriptors.
 *
 * @returns {string[]} Descriptor ids
 */
export function listSiteDescriptors() {
  return Object.keys(SITE_DESCRIPTORS);
}

/**
 * Resolve a session `site` option: a shipped descriptor id, or a descriptor
 * object passed through unchanged (the asker validates its shape).
 *
 * @param {object|string} site - Descriptor id or descriptor object
 * @returns {object} Site descriptor
 */
export function resolveSiteDescriptor(site) {
  if (typeof site === 'string') {
    if (!Object.hasOwn(SITE_DESCRIPTORS, site)) {
      throw new TypeError(
        `Unknown site descriptor "${site}". Known descriptors: ${listSiteDescriptors().join(', ')}`
      );
    }
    return SITE_DESCRIPTORS[site];
  }
  if (site === null || typeof site !== 'object') {
    throw new TypeError('site must be a descriptor object or a descriptor id');
  }
  return site;
}
