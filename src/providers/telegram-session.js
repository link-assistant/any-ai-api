/**
 * Telegram session: serves chat completions by driving Telegram Web in a
 * logged-in browser session, so popular Telegram bots can answer through the
 * OpenAI-compatible API "via Telegram itself". Telegram forbids bots from
 * messaging other bots, so a user account is the only way to reach them
 * programmatically; the session uses that account's web client through
 * browser-commander — no Telegram dependency, no bot token, and no
 * long-poll/webhook server.
 *
 * Flow: open Telegram Web in a headed browser with a persistent profile, a
 * human completes the QR login once (the profile keeps it afterwards), the
 * session opens the configured chat, types the prompt into the composer,
 * presses Enter, and reads the newest incoming message back. The answer
 * wait requires two new messages by default: your own prompt plus at least
 * one reply, so the extractor never reads your prompt back.
 *
 * Telegram Web changes its markup frequently, and the default selectors
 * below are best-effort: environments that cannot reach web.telegram.org
 * cannot re-verify them. Every selector is overridable through
 * `selectors`, and the chat-opening step can be replaced with a custom
 * `openChat` function; adjust them when the defaults stop matching. The
 * flow itself is selector-independent and unit-tested with an injected
 * commander.
 *
 * Terms-of-service notice: automating Telegram and the bots inside it can
 * violate Telegram's terms and the bot operators' rules. Keep request
 * volumes low, and prefer official API access whenever a key or free tier
 * is available.
 */

import { createBrowserCommanderAsker } from './browser-commander-session.js';

/** Telegram Web app URL the session opens. */
export const TELEGRAM_WEB_URL = 'https://web.telegram.org/a/';

/**
 * Best-effort Telegram Web selectors. `chatEntry` is a template with a
 * `{chat}` placeholder replaced by the normalized peer id or username.
 */
export const TELEGRAM_SELECTORS = Object.freeze({
  composer: "div.input-button-input[contenteditable='true']",
  chatEntry: '[data-peer-id="{chat}"]',
  answer: '.message-text',
});

const CHAT_PATTERN = /^-?[A-Za-z0-9_]{1,255}$/;
const T_ME_PREFIX = /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\//i;

/**
 * Normalize a chat reference into a value safe to embed in a selector.
 * Accepts a numeric peer id, a username, or a t.me link; strips the link
 * prefix and a leading `@`.
 *
 * @param {string|number} chat - Peer id, username, or t.me link
 * @returns {string} Normalized chat reference
 */
export function normalizeTelegramChat(chat) {
  if (
    (typeof chat !== 'string' && typeof chat !== 'number') ||
    String(chat).trim() === ''
  ) {
    throw new TypeError('chat must be a peer id, username, or t.me link');
  }
  const normalized = String(chat)
    .trim()
    .replace(T_ME_PREFIX, '')
    .replace(/^@/, '');
  if (!CHAT_PATTERN.test(normalized)) {
    throw new TypeError(
      `chat "${chat}" is not a valid peer id or username (letters, digits, underscore, and a leading minus only)`
    );
  }
  return normalized;
}

function pickSelector(value, fallback) {
  return typeof value === 'string' && value !== '' ? value : fallback;
}

/**
 * Create an `ask` function that drives Telegram Web through an injected
 * browser-commander commander. The commander is injected so the flow can be
 * tested without a real browser.
 *
 * @param {object} options
 * @param {object} options.commander - browser-commander commander for the page
 * @param {string|number} options.chat - Peer id, username, or t.me link of the bot/chat to talk to
 * @param {object} [options.selectors] - Overrides for `TELEGRAM_SELECTORS` (`composer`, `chatEntry`, `answer`, `webUrl`)
 * @param {number} [options.readyTimeout] - Ms to wait for the composer after opening (default 120000; the QR login happens inside this window)
 * @param {number} [options.answerTimeout] - Ms to wait for a reply (default 60000)
 * @param {number} [options.minNew] - New messages to wait for before reading (default 2: the prompt plus one reply)
 * @param {(commander: object, chat: string) => Promise<void>} [options.openChat] - Custom chat-opening step, e.g. search-based navigation for chats missing from the list
 * @returns {{ ask: (prompt: string) => Promise<string>, open: () => Promise<void> }} Session with an `ask` function and an explicit `open`
 */
export function createTelegramAsker({
  commander,
  chat,
  selectors = {},
  readyTimeout,
  answerTimeout,
  minNew = 2,
  openChat,
} = {}) {
  const target = normalizeTelegramChat(chat);
  if (
    selectors !== null &&
    (typeof selectors !== 'object' || Array.isArray(selectors))
  ) {
    throw new TypeError('selectors must be an object');
  }
  if (openChat !== undefined && typeof openChat !== 'function') {
    throw new TypeError('openChat must be a function');
  }
  const site = {
    url: pickSelector(selectors.webUrl, TELEGRAM_WEB_URL),
    composer: pickSelector(selectors.composer, TELEGRAM_SELECTORS.composer),
    submit: 'enter',
    answer: pickSelector(selectors.answer, TELEGRAM_SELECTORS.answer),
    minNew,
  };
  if (readyTimeout !== undefined) {
    site.readyTimeout = readyTimeout;
  }
  if (answerTimeout !== undefined) {
    site.answerTimeout = answerTimeout;
  }
  const session = createBrowserCommanderAsker({ commander, site });
  const opener =
    openChat ??
    (async () => {
      const template = pickSelector(
        selectors.chatEntry,
        TELEGRAM_SELECTORS.chatEntry
      );
      await commander.click({
        selector: template.split('{chat}').join(target),
      });
    });
  let ready = false;
  async function ensureOpen() {
    if (ready) {
      return;
    }
    await session.open();
    await opener(commander, target);
    ready = true;
  }
  return {
    ask: async (prompt) => {
      await ensureOpen();
      return session.ask(prompt);
    },
    open: ensureOpen,
  };
}

/**
 * Launch a real browser and return a Telegram session. This is the only
 * place the optional browser-commander dependency is required, imported
 * lazily so the rest of the library works without it installed.
 *
 * @param {object} options
 * @param {string|number} options.chat - Peer id, username, or t.me link of the bot/chat to talk to
 * @param {object} [options.selectors] - Overrides for `TELEGRAM_SELECTORS`
 * @param {number} [options.readyTimeout] - Ms to wait for the composer (the QR login window)
 * @param {number} [options.answerTimeout] - Ms to wait for a reply
 * @param {number} [options.minNew] - New messages to wait for before reading (default 2)
 * @param {(commander: object, chat: string) => Promise<void>} [options.openChat] - Custom chat-opening step
 * @param {'playwright'|'puppeteer'} [options.engine] - browser-commander engine (default playwright)
 * @param {string} [options.channel] - Installed Chrome-family channel (default chrome)
 * @param {boolean} [options.headless] - Run headlessly (default false; the QR login needs a headed window)
 * @param {string} [options.userDataDir] - Persistent profile so the login survives restarts
 * @param {string[]} [options.restrictions] - browser-commander restriction ids (default ['basic-password-store'])
 * @param {boolean} [options.verbose] - browser-commander verbose logging
 * @returns {Promise<object>} Session: `{ ask, open, page, close, commander }`
 */
export async function launchTelegramSession(options = {}) {
  const {
    chat,
    selectors,
    readyTimeout,
    answerTimeout,
    minNew,
    openChat,
    engine,
    channel = 'chrome',
    headless,
    userDataDir,
    restrictions = ['basic-password-store'],
    verbose = false,
  } = options;
  // Validate before launching so a bad chat never leaks a browser.
  const target = normalizeTelegramChat(chat);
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
  try {
    const commander = browserCommander.makeBrowserCommander({
      page,
      verbose,
    });
    const asker = createTelegramAsker({
      commander,
      chat: target,
      selectors,
      readyTimeout,
      answerTimeout,
      minNew,
      openChat,
    });
    return { ...asker, page, close, commander };
  } catch (error) {
    await close();
    throw error;
  }
}
