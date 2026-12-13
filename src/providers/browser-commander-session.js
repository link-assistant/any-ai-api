/**
 * browser-commander session: builds the `ask` function that the web-access
 * provider calls, by driving a browser-commander commander against a web AI
 * page. browser-commander is an optional dependency and is imported lazily
 * inside `launchWebAccessSession`, so this module loads and can be unit-tested
 * without it: `createBrowserCommanderAsker` takes an injected commander.
 *
 * The page is opened with a persistent profile so a human can complete login
 * or a CAPTCHA once. Automation then waits for the composer to appear, which
 * is what unblocks after the human finishes; nothing here bypasses a CAPTCHA.
 *
 * Chat pages accumulate messages, so the answer selector usually matches
 * several elements and strict engines reject that. The flow therefore counts
 * matches before submitting, waits for the count to grow, and reads the last
 * match — the newest assistant message. Pages that replace messages should
 * provide a custom `readAnswer` extractor.
 *
 * The newest match is read with `commander.evaluate` because browser-commander
 * 0.37.0 `textContent`/`innerText` drop the `index` option their locator
 * helper supports, which makes them fail in strict mode on multi-match
 * selectors (reported upstream; evaluate is the engine-agnostic workaround).
 *
 * Terms-of-service notice: driving a provider's website without permission
 * can violate its terms of service and fair-use limits. Use only sites you
 * are allowed to automate, keep request volumes low, and prefer official API
 * access whenever a key or free tier is available.
 */

import { resolveSiteDescriptor } from './site-descriptors.js';

const DEFAULT_READY_TIMEOUT = 120000;
const DEFAULT_ANSWER_TIMEOUT = 60000;
const POLL_INTERVAL_MS = 250;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs in the page: returns the textContent of the match at `index`, or ''.
 * Kept top-level so browser-commander can serialize it for page evaluation.
 */
/* global document */
function readNewestText(selector, index) {
  const nodes = document.querySelectorAll(selector);
  const node = nodes[index];
  return node && typeof node.textContent === 'string' ? node.textContent : '';
}

function assertSite(site) {
  if (!site || typeof site !== 'object') {
    throw new TypeError('site must be an object');
  }
  if (typeof site.url !== 'string' || site.url === '') {
    throw new TypeError('site.url must be a non-empty string');
  }
  if (typeof site.composer !== 'string' || site.composer === '') {
    throw new TypeError('site.composer must be a non-empty selector');
  }
  const hasSelectorAnswer =
    typeof site.answer === 'string' && site.answer !== '';
  const hasCustomAnswer = typeof site.readAnswer === 'function';
  if (!hasSelectorAnswer && !hasCustomAnswer) {
    throw new TypeError(
      'site.answer (selector) or site.readAnswer (function) is required'
    );
  }
  if (site.minNew !== undefined) {
    if (!Number.isInteger(site.minNew) || site.minNew < 1) {
      throw new TypeError('site.minNew must be an integer >= 1');
    }
  }
}

/**
 * Create an `ask` function backed by a browser-commander commander.
 *
 * The commander is the object `makeBrowserCommander({ page })` returns; it is
 * injected here so the flow can be tested without a real browser. On the first
 * call the session navigates to `site.url` and waits for `site.composer` to
 * appear — that wait is what gives a human time to finish a login or CAPTCHA
 * in the headed browser before automation types the prompt.
 *
 * @param {object} options
 * @param {object} options.commander - browser-commander commander for the page
 * @param {object} options.site - Site descriptor: `url`, `composer`, optional `submit` (a selector to click, or `'enter'` to press the Enter key), either `answer` (selector for the newest assistant message) or `readAnswer` (custom extractor), and optional `minNew` (how many new matches to wait for before reading; sites that echo the prompt into the answer selector need 2)
 * @param {number} [options.site.readyTimeout] - Ms to wait for the composer (default 120000)
 * @param {number} [options.site.answerTimeout] - Ms to wait for a new answer (default 60000)
 * @returns {{ ask: (prompt: string) => Promise<string>, open: () => Promise<void> }} Session with an `ask` function and an explicit `open`
 */
export function createBrowserCommanderAsker({ commander, site }) {
  if (
    !commander ||
    typeof commander.goto !== 'function' ||
    typeof commander.fill !== 'function' ||
    typeof commander.waitForSelector !== 'function' ||
    typeof commander.count !== 'function' ||
    typeof commander.evaluate !== 'function'
  ) {
    throw new TypeError(
      'commander must be a browser-commander commander with goto, fill, waitForSelector, count and evaluate'
    );
  }
  assertSite(site);
  if (
    typeof site.submit === 'string' &&
    site.submit.toLowerCase() === 'enter' &&
    (!commander.keyboard || typeof commander.keyboard.press !== 'function')
  ) {
    throw new TypeError(
      "site.submit 'enter' requires a commander with keyboard.press"
    );
  }

  const {
    url,
    composer,
    submit,
    answer,
    readAnswer,
    minNew = 1,
    readyTimeout = DEFAULT_READY_TIMEOUT,
    answerTimeout = DEFAULT_ANSWER_TIMEOUT,
  } = site;

  let opened = false;

  async function open() {
    await commander.goto({ url });
    await commander.waitForSelector({
      selector: composer,
      timeout: readyTimeout,
    });
    opened = true;
  }

  async function countAnswers() {
    const total = await commander.count({ selector: answer });
    return typeof total === 'number' ? total : 0;
  }

  async function extractAnswer(baseline) {
    if (typeof readAnswer === 'function') {
      return readAnswer(commander);
    }
    const deadline = Date.now() + answerTimeout;
    for (;;) {
      const total = await countAnswers();
      if (total >= baseline + minNew) {
        const text = await commander.evaluate({
          fn: readNewestText,
          args: [answer, total - 1],
        });
        if (typeof text === 'string' && text.trim() !== '') {
          return text;
        }
      }
      if (Date.now() >= deadline) {
        throw new Error(
          `timed out after ${answerTimeout}ms waiting for ${minNew} new answer${minNew === 1 ? '' : 's'} matching "${answer}"`
        );
      }
      await sleep(POLL_INTERVAL_MS);
    }
  }

  async function ask(prompt) {
    if (typeof prompt !== 'string' || prompt.trim() === '') {
      throw new TypeError('prompt must be a non-empty string');
    }
    if (!opened) {
      await open();
    }
    const baseline =
      typeof readAnswer === 'function' ? 0 : await countAnswers();
    await commander.fill({ selector: composer, text: prompt });
    if (typeof submit === 'string' && submit !== '') {
      if (submit.toLowerCase() === 'enter') {
        await commander.keyboard.press('Enter');
      } else {
        await commander.click({ selector: submit });
      }
    }
    return extractAnswer(baseline);
  }

  return { ask, open };
}

/**
 * Launch a real browser and return a web-access session. This is the only
 * place the optional browser-commander dependency is required, imported
 * lazily so the rest of the library works without it installed.
 *
 * Launches default to the `basic-password-store` restriction so Chrome keeps
 * cookie keys unencrypted and never contacts libsecret/KWallet, which on
 * some desktops pops an interactive unlock dialog that stalls automation.
 * Pass `restrictions: []` to opt out, or add other restriction ids from
 * browser-commander's launch-restrictions.json.
 *
 * @param {object} [options]
 * @param {object|string} options.site - Site descriptor object, or the id of a shipped descriptor (see `SITE_DESCRIPTORS`)
 * @param {'playwright'|'puppeteer'} [options.engine] - browser-commander engine (default playwright)
 * @param {string} [options.channel] - Installed Chrome-family channel, e.g. 'chrome' (default chrome)
 * @param {boolean} [options.headless] - Run headlessly (default false; a headed browser is needed for human login/CAPTCHA)
 * @param {string} [options.userDataDir] - Persistent profile so login survives restarts
 * @param {string[]} [options.restrictions] - browser-commander restriction ids (default ['basic-password-store'])
 * @param {boolean} [options.verbose] - browser-commander verbose logging
 * @returns {Promise<object>} Session: `{ ask, open, page, close, commander }`
 */
export async function launchWebAccessSession(options = {}) {
  const {
    site,
    engine,
    channel = 'chrome',
    headless,
    userDataDir,
    restrictions = ['basic-password-store'],
    verbose = false,
  } = options;
  const resolvedSite = resolveSiteDescriptor(site);
  // The specifier is held in a variable so bundlers cannot analyze the
  // dynamic import: browser-commander is an optional dependency, and a
  // static specifier would make bundlers (Vite/Rollup) fail to build any
  // app that imports this module without the package installed.
  const specifier = 'browser-commander';
  const browserCommander = await import(specifier);
  const { page, close } = await browserCommander.launchRealBrowser({
    engine,
    channel,
    headless,
    userDataDir,
    restrictions,
    verbose,
  });
  const commander = browserCommander.makeBrowserCommander({ page, verbose });
  const asker = createBrowserCommanderAsker({ commander, site: resolvedSite });
  return { ...asker, page, close, commander };
}
