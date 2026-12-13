# any-ai-api

An OpenAI-compatible API (chat completions and responses) with pluggable AI
providers, giving users without API credentials programmatic access to AI
models. This is the first increment of the
[any-ai-api product](https://github.com/link-assistant/any-ai-api/issues/7),
built on a comprehensive template for AI-driven JavaScript/TypeScript
development with full CI/CD pipeline support.

This repository publishes the real test package
`@link-assistant/any-ai-api` so the template release pipeline is
validated end to end with npm trusted publishing.

## Features

- **OpenAI-compatible API**: `GET /v1/models`, `GET /v1/models/{model}`, `POST /v1/chat/completions`, `POST /v1/responses`, and `POST /v1/embeddings` so existing OpenAI clients work unchanged
- **Many providers**: ~35 built-in presets (OpenAI, Anthropic, Google Gemini, Azure OpenAI, DeepSeek, Groq, OpenRouter, and more) enabled by environment variables, plus a pluggable registry with aliases, `provider/model` prefixes, wildcards, and fallback chains
- **Streaming**: server-sent-events for chat completions and responses, with per-provider translation (OpenAI, Anthropic, Gemini, Azure)
- **Tool calling and multimodal input**: tools, tool choice, structured output, images, and sampling parameters are validated and forwarded
- **Reliability**: upstream timeouts, retries with backoff, `Retry-After` handling, cancellation propagation, and redacted errors
- **Operations**: optional bearer auth, CORS allowlist, rate limiting, request IDs, structured logs, health endpoint, configurable body limits
- **CLI**: `any-ai-api serve` starts the gateway from environment variables or a JSON / Links Notation (`.lino`) config file; `any-ai-api --list-providers` prints the catalog
- **Web access**: a `web-access` provider that drives a provider's website through a real browser (opt-in, with terms-of-service warnings), shipped site descriptors for the named sites, and a Telegram Web session for reaching popular bots "via Telegram itself"
- **Telegram bot front end**: a dependency-free Telegram Bot API client with long-polling and webhook modes, so a Telegram chat becomes a chat front for any registered provider
- **CLI coding agents**: serve Claude Code, Codex, OpenCode, Qwen Code, Gemini CLI, or `agent` as OpenAI-compatible models through agent-commander (optional dependency, lazily imported)
- **Multi-runtime support**: Works with Bun, Node.js, and Deno
- **Universal testing**: Uses [test-anywhere](https://github.com/link-foundation/test-anywhere) for cross-runtime tests
- **Automated releases**: Changesets-based versioning with GitHub Actions
- **Optional Docker Hub publishing**: Docker images can be published after the matching npm version is visible
- **Universal app example**: React UI for the package API with GitHub Pages, Electron, and Capacitor build paths
- **Code quality**: ESLint + Prettier with pre-commit hooks via Husky
- **Package manager agnostic**: Works with bun, npm, yarn, pnpm, and deno
- **Broken link checks**: Automated link validation with [lychee](https://github.com/lycheeverse/lychee-action) and Web Archive fallback suggestions

## Quick Start

### Run the Chat Completions API

```js
import {
  createEchoProvider,
  createProviderRegistry,
} from '@link-assistant/any-ai-api';
import { startServer } from '@link-assistant/any-ai-api/server';

const registry = createProviderRegistry([createEchoProvider()]);
const server = await startServer({ registry, port: 3000 });
console.log(`Listening on ${server.baseUrl}`);
```

Then talk to it with any OpenAI-compatible client:

```bash
curl http://127.0.0.1:3000/v1/models

curl http://127.0.0.1:3000/v1/chat/completions \
  -H 'content-type: application/json' \
  -d '{"model": "echo", "messages": [{"role": "user", "content": "Hello"}]}'
```

The `echo` provider replies with the last message, so it is useful for
development and tests without any network access. To serve real models, add
the `openai-compatible` provider pointed at an official API endpoint:

```js
import {
  createOpenAiCompatibleProvider,
  createProviderRegistry,
} from '@link-assistant/any-ai-api';
import { startServer } from '@link-assistant/any-ai-api/server';

const registry = createProviderRegistry([
  createOpenAiCompatibleProvider({
    baseUrl: 'https://api.openai.com/v1',
    apiKey: process.env.OPENAI_API_KEY,
  }),
]);
const server = await startServer({ registry, port: 3000 });
```

### Using This Template

1. Click "Use this template" on GitHub to create a new repository
2. Clone your new repository
3. Update `package.json` with your package name and description
4. Install dependencies: `bun install`
5. Start developing!

### Development

```bash
# Install dependencies
bun install

# Run tests
bun test --timeout 30000

# Or with other runtimes:
npm test
deno test -A --parallel

# Lint code
bun run lint

# Format code
bun run format

# Check all (lint + format + file size)
bun run check

# Build the universal React example app
npm install --prefix examples/universal-app
npm run example:web:build
npm run example:desktop:package

# Try the CLI locally
node bin/any-ai-api.js --help
```

## OpenAI-Compatible API

The server exposes the OpenAI endpoints clients expect:

| Route                  | Method | Description                                                                                                        |
| ---------------------- | ------ | ------------------------------------------------------------------------------------------------------------------ |
| `/v1/models`           | GET    | Lists the models served by every registered provider                                                               |
| `/v1/models/{model}`   | GET    | Retrieves one model entry                                                                                          |
| `/v1/chat/completions` | POST   | Runs a chat completion against the provider that serves the requested model; `stream: true` streams SSE chunks     |
| `/v1/responses`        | POST   | Runs the Responses dialect (`input` in, response object out) through the same providers; supports streaming events |
| `/v1/embeddings`       | POST   | Serves embeddings from providers that expose them                                                                  |
| `/health`              | GET    | Liveness probe with uptime and provider count                                                                      |

Requests and responses follow the OpenAI shapes: a chat request carries
`model` and `messages` (string content or content-part arrays for images),
plus optional `temperature`, `top_p`, `max_tokens`, `stop`, `seed`,
`presence_penalty`, `frequency_penalty`, `logprobs`, `reasoning_effort`,
`tools`, `tool_choice`, `parallel_tool_calls`, `response_format`, and
`stream`/`stream_options`. A completion response carries `id`, `object`,
`created`, `model`, `choices` (with `tool_calls` and `reasoning_content` when
the provider returns them), and `usage`. A responses request carries `model`
and `input` (a string or a list of input items, plus optional `instructions`,
`temperature`, `top_p`, `max_output_tokens`, `tools`, `text.format`, and
`stream`) and replies with the `response` object carrying `output` messages.
Errors use the OpenAI error shape with a `type` such as
`invalid_request_error`, `model_not_found`, or `api_error`, and every response
carries an `x-request-id` header for tracing.

### Streaming example

```bash
curl http://127.0.0.1:3000/v1/chat/completions \
  -H 'content-type: application/json' \
  -d '{"model": "echo", "messages": [{"role": "user", "content": "Hello"}], "stream": true}'
```

The response is a sequence of `chat.completion.chunk` SSE events ending with
`data: [DONE]`. Providers without a native stream (for example web-access)
fall back to a single chunk carrying the full answer.

### Providers

A provider is any object with a `name`, a `models` list (or an async
`listModels()` discovery method), and a `chatCompletion(request)` method;
providers may also implement `chatCompletionStream`, `embeddings`, and accept
an abort `signal`. The package ships these factories:

- **`echo`** (`createEchoProvider`): deterministic and offline. Replies with
  the last message and reports token estimates derived from message length.
  Serves the `echo` model by default; pass `models` to serve more names.
- **`openai-compatible`** (`createOpenAiCompatibleProvider`): proxies to any
  endpoint that speaks the OpenAI protocol (OpenAI, DeepSeek, and other
  compatible gateways or local servers). Accepts `baseUrl`, optional `apiKey`
  (bearer by default), auth-style and header overrides, extra headers/query/
  body, static or discovered models, and resilience options.
- **`anthropic`** (`createAnthropicProvider`): native Anthropic Messages API
  translation (system extraction, `tool_use`/`tool_result`, images, SSE
  events, model discovery).
- **`google`** (`createGoogleProvider`): native Gemini translation
  (`contents`, `systemInstruction`, `functionCall`/`functionResponse`,
  `usageMetadata`, embeddings, model discovery).
- **`azure`** (`createAzureOpenAiProvider`): Azure OpenAI deployment routes
  with `api-key` auth and `api-version`.
- **Catalog** (`createProviderFromCatalog`, `createProvidersFromEnv`): ~35
  provider presets selected by id or discovered from environment keys. See
  [docs/providers.md](docs/providers.md) for the full matrix.
- **`web-access`** (`createWebAccessProvider`): serves models through an
  injected `ask(prompt)` function, so any prompt-driven answer source can be
  plugged in. Pair it with `launchWebAccessSession` to drive a real browser
  (see below), with `launchTelegramSession` to reach popular Telegram bots,
  or with `launchAgentCommanderSession` to serve agent CLIs.

> **Always prefer direct API access.** Every provider here is a fallback for
> users who lack API credentials. If you can get an official API key — from
> the provider, or through a gateway such as the
> [link-assistant router](https://github.com/link-assistant) — use it instead.
> Direct API access is faster, more reliable, and unambiguously within the
> provider's terms.
>
> **Free tiers first.** Many providers offer free API tiers, free credits for
> new accounts, or very cheap entry-level models, and open-weight models can
> be served locally at no cost. Check those before reaching for the
> web-access path: a free API key gives you the same OpenAI-compatible
> surface this package speaks, with no browser, no bot detection, and no
> terms-of-service grey area.

> **Terms-of-service warning — you are responsible.** Driving a provider's
> website (for example DeepSeek, Yandex Alice, or Google AI Mode) with a real
> browser can violate that site's terms of service, and automated access may
> trip bot detection. This package provides the mechanism, not permission:
> you are responsible for checking the site's terms and for fair use. The
> product never bypasses CAPTCHAs or logins — a human solves those in the
> headed browser window, and the session then automates everything else.

### Web access through a real browser

`launchWebAccessSession` starts a real Chrome-family browser via
[browser-commander](https://www.npmjs.com/package/browser-commander) and
returns a session that types a prompt into a chat site's composer and reads
the newest answer back:

```js
import {
  createProviderRegistry,
  createWebAccessProvider,
  launchWebAccessSession,
} from '@link-assistant/any-ai-api';
import { startServer } from '@link-assistant/any-ai-api/server';

const session = await launchWebAccessSession({
  site: {
    url: 'https://chat.example.com',
    composer: 'textarea#prompt',
    submit: 'button[type=submit]',
    answer: '.message.assistant',
    answerTimeout: 60000,
  },
  // headless defaults to false: a headed window lets a human solve
  // logins and CAPTCHAs once; userDataDir keeps the login afterwards.
  userDataDir: './.profile',
});

const registry = createProviderRegistry([
  createWebAccessProvider({ name: 'example-web', ask: session.ask }),
]);
const server = await startServer({ registry, port: 3000 });
```

The browser launches with browser-commander's `basic-password-store`
restriction by default, so Chrome keeps cookie keys unencrypted instead of
contacting libsecret/KWallet — no unlock dialog can stall automation on a
fresh desktop. Pass `restrictions: []` to opt out or add other restriction
ids. `headless: true` runs without a window (useful in CI); the default is
headed so a human can complete logins and CAPTCHAs in the window.

The answer selector must match the accumulated assistant messages on the
page; the session counts matches before submitting, waits for the count to
grow, and reads the newest one. Sites that echo the prompt into the answer
selector (or otherwise need more than one new match) set `minNew: 2`. Sites
that replace messages instead of appending them should pass a custom
`readAnswer` extractor. `submit` is optional: give the selector of the
control that submits the prompt, or `'enter'` to press the Enter key — how
many chat sites submit.

### Site descriptors for the named sites

The product issue names DeepSeek's website, Yandex Alice, and Google AI
Mode. Verified descriptors ship as code in `SITE_DESCRIPTORS`, so a session
can be launched by id:

```js
import { launchWebAccessSession } from '@link-assistant/any-ai-api';

const session = await launchWebAccessSession({
  site: 'alice', // SITE_DESCRIPTORS.alice
  userDataDir: './.profile',
});
```

Site markup changes, so re-verify a descriptor when it stops working, and
pass a descriptor object (or `resolveSiteDescriptor`) for any site not
shipped here. The terms-of-service warning above applies to all of them.

**Yandex Alice** — shipped as `SITE_DESCRIPTORS.alice`, verified working
without login. A single question round-tripped through the HTTP API with
this descriptor (`/v1/chat/completions` → 200 with the site's answer):

```js
const aliceSite = {
  url: 'https://alice.yandex.ru/',
  composer: 'textarea.AliceInput-Textarea',
  submit: 'enter',
  answer: '.FuturisMarkdown',
};
```

`.FuturisMarkdown` matches only assistant messages, so the newest-match
extraction reads the answer, not your prompt.

**DeepSeek** — requires login. `chat.deepseek.com` redirects to a sign-in
page, so a human completes the login once in the headed window (the
persistent `userDataDir` keeps it afterwards). Inspect the composer and
answer selectors after logging in and fill them in:

```js
const deepSeekSite = {
  url: 'https://chat.deepseek.com',
  composer: '<inspect after login>',
  submit: 'enter',
  answer: '<inspect after login>',
};
```

**Google AI Mode** — blocked without login. The homepage search box
(`textarea.gLFyf`) is reachable, but it submits an ordinary search rather
than an AI-mode question, and AI Mode itself requires signing in. Complete
a login in the headed window first, then inspect the AI Mode composer and
answer selectors.

### Telegram bot front end

`createTelegramBot` turns a Telegram chat into a front end for the gateway:
messages arrive over long polling, `complete` answers them through whatever
providers you registered, and replies go back through the Bot API. The Bot
API is plain HTTPS JSON, so the client uses `fetch` and the package gains no
dependency:

```js
import {
  createGatewayBotComplete,
  createProviderRegistry,
  createTelegramBot,
} from '@link-assistant/any-ai-api';

const registry = createProviderRegistry([/* your providers */]);
const bot = createTelegramBot({
  token: process.env.TELEGRAM_BOT_TOKEN,
  complete: createGatewayBotComplete({ registry, model: 'gpt-5.2' }),
});
await bot.start(); // long polling until bot.stop()
```

The CLI runs the same bot with long polling and the registry built from your
environment or config file:

```bash
TELEGRAM_BOT_TOKEN=... npx any-ai-api telegram --model gpt-5.2
```

For hosted deployments, `createTelegramWebhookHandler` processes updates that
Telegram pushes to an HTTPS endpoint and verifies the
`X-Telegram-Bot-Api-Secret-Token` header:

```js
const handler = createTelegramWebhookHandler({
  token: process.env.TELEGRAM_BOT_TOKEN,
  secretToken: process.env.TELEGRAM_WEBHOOK_SECRET,
  complete: createGatewayBotComplete({ registry, model: 'gpt-5.2' }),
});
// mount handler.handleUpdate(update, { headers }) on any HTTP server,
// then register the endpoint with handler.setWebhook({ url, secretToken })
```

Long replies are split into consecutive messages (Telegram caps a message at
4096 characters), a typing action is sent before each answer, and failures are
reported back to the chat unless you pass `onError`. Privacy note: messages
travel through Telegram's servers and then to whichever provider answers the
completion, so keep secrets out of bot chats.

### Telegram Web sessions for popular bots

The bot front end above answers _through_ your gateway; the reverse direction
— reaching **popular AI bots inside Telegram** (the issue's "free/paid access
via Telegram itself") — needs a user account, because Telegram forbids bots
from messaging other bots. `launchTelegramSession` drives Telegram Web in a
logged-in browser session through browser-commander: no Telegram dependency,
no bot token, no webhook server. A human completes the QR login once in the
headed window; the persistent profile keeps it afterwards:

```js
import {
  createProviderRegistry,
  createWebAccessProvider,
  launchTelegramSession,
} from '@link-assistant/any-ai-api';

const session = await launchTelegramSession({
  chat: 'https://t.me/your_favorite_bot', // peer id, username, or t.me link
  userDataDir: './.telegram-profile',
});

const registry = createProviderRegistry([
  createWebAccessProvider({ name: 'telegram-bot', ask: session.ask }),
]);
```

The session opens the chat, types the prompt, presses Enter, and waits for
two new messages — your prompt plus at least one reply — so it never reads
your own message back. Telegram Web changes its markup frequently and the
default selectors (`TELEGRAM_SELECTORS`) are best-effort; every selector is
overridable through `selectors`, and a chat missing from the list can be
opened with a custom `openChat` step:

```js
const session = await launchTelegramSession({
  chat: 123456789,
  selectors: {
    composer: 'div.input-button-input[contenteditable="true"]',
    chatEntry: '[data-peer-id="{chat}"]',
    answer: '.message-text',
  },
  openChat: async (commander, chat) => {
    // search-based navigation for chats missing from the recent list
  },
});
```

Automating Telegram and the bots inside it can violate Telegram's terms and
the bot operators' rules: keep request volumes low, and prefer official API
access whenever a key or free tier is available.

### CLI coding agents via agent-commander

`launchAgentCommanderSession` serves a CLI coding agent — Claude Code, Codex,
OpenCode, Qwen Code, Gemini CLI, or `agent` — as an OpenAI-compatible model
through [agent-commander](https://www.npmjs.com/package/agent-commander):

```js
import {
  createProviderRegistry,
  createWebAccessProvider,
  launchAgentCommanderSession,
} from '@link-assistant/any-ai-api';

const session = await launchAgentCommanderSession({
  tool: 'claude',
  workingDirectory: '/tmp/project',
  model: 'sonnet',
  readOnly: true,
});

const registry = createProviderRegistry([
  createWebAccessProvider({
    name: 'claude-code',
    models: ['claude-code'],
    ask: session.ask,
  }),
]);
```

The `web-access` provider factory is ask-generic — it composes the request
messages into one prompt and hands it to `ask` — so any prompt-in/text-out
source works. Each prompt is one detached agent run collected with `stop`, and
the agent's plain-text output becomes the completion.

agent-commander is an optional dependency imported lazily, and it requires
Node 22 or later while this package supports Node 20, so the integration is
strictly opt-in and the core stays runnable on older runtimes.
`createAgentCommanderAsker` takes an injected agent factory, so the flow is
testable without the package or any CLI installed.

### Router integration

The `openai-compatible` provider needs no special code for the
[link-assistant router](https://github.com/link-assistant): point it at the
router's canonical route and use your `la_sk_…` token (for example from
`LINK_ASSISTANT_TOKEN`):

```js
createOpenAiCompatibleProvider({
  baseUrl: 'https://<router-host>/api/services/openai/v1',
  apiKey: process.env.LINK_ASSISTANT_TOKEN,
});
```

The router also serves a Responses dialect at
`/api/services/codex/v1`, which this package's own `/v1/responses` route can
front with the same provider.

### CLI

```bash
npx any-ai-api serve                 # start from environment variables
npx any-ai-api serve --echo          # offline server with the echo provider
npx any-ai-api serve --config gateway.lino
TELEGRAM_BOT_TOKEN=... npx any-ai-api telegram --model gpt-5.2  # Telegram bot front end
npx any-ai-api --list-providers      # print the provider catalog and exit
npx any-ai-api --help
```

`serve` binds `PORT`/`HOST` (default `127.0.0.1:3000`) and accepts `--api-key`
(repeatable), `--cors`, `--rate-limit <max>/<windowMs>`, `--include-local`,
and `--echo`. It shuts down gracefully on SIGINT/SIGTERM and logs structured
JSON events. `telegram` accepts `--model` (default: the first registered
model), `--token` (default: `TELEGRAM_BOT_TOKEN` or `telegram.token` in the
config file), and `--system-prompt`, and stops on SIGINT/SIGTERM.

### Environment bootstrap

Setting a provider key enables that provider automatically — no config file
needed. Copy [`.env.example`](.env.example) and fill in what you use:

```bash
OPENAI_API_KEY=sk-...            # -> openai provider
ANTHROPIC_API_KEY=sk-ant-...     # -> anthropic provider
GOOGLE_API_KEY=...               # -> google provider
ANY_AI_API_INCLUDE_LOCAL=1       # -> ollama, lmstudio, llamacpp, vllm
```

Server-level variables: `ANY_AI_API_KEYS` (required client bearer keys),
`ANY_AI_API_CORS_ORIGINS`, `ANY_AI_API_RATE_LIMIT_MAX`,
`ANY_AI_API_RATE_LIMIT_WINDOW_MS`, `ANY_AI_API_BODY_LIMIT_BYTES`,
`ANY_AI_API_REQUEST_TIMEOUT_MS`, `ANY_AI_API_TRUST_PROXY`. The full provider
matrix lives in [docs/providers.md](docs/providers.md).

### Configuration files

`--config` accepts JSON or Links Notation (`.lino`), the portable text format
of the [associative technology stack](https://github.com/link-assistant/formal-ai/blob/main/docs/associative-tech-stack.md):

```lino
# gateway.lino
config:
  useEnv true
  port 3000
  aliases aliases_link
  fallbacks fallbacks_link

aliases_link:
  fast groq/llama-3.3-70b

fallbacks_link:
  gpt-4o fallbacks_gpt_4o

fallbacks_gpt_4o:
  groq/llama-3.3-70b
```

The same shape works as JSON (`{"useEnv": true, "port": 3000, ...}`). Config
keys: `providers` (explicit `echo`, `openai-compatible`, or catalog `id`
entries), `aliases`, `fallbacks` (per-model chains, `*` as catch-all),
`defaultProvider` (wildcard for unknown models), `modelsCacheTtlMs`,
`useEnv` (default true; explicit providers replace discovery), and `server`
(apiKeys, cors, rateLimit, bodyLimitBytes, requestTimeoutMs, trustProxy).
`parseLinksNotation`/`formatLinksNotation` are exported from the main entry
for reading and writing the format in code.

### Model routing

Model ids resolve in this order: alias, `provider/model` prefix, exact model
match, wildcard provider (`models: ['*']`), and `defaultProvider`. Provider
model lists are discovered lazily and cached (`modelsCacheTtlMs`, default
60s); a provider that fails discovery does not break `/v1/models` for the
others. `fallbacks` chain a model to other providers when the first fails
with a retryable error (429/5xx/network), honoring upstream `Retry-After`.

### Server security options

All controls are opt-in and log their active policy at startup:

| Option             | Env                             | Effect                                           |
| ------------------ | ------------------------------- | ------------------------------------------------ |
| `apiKeys`          | `ANY_AI_API_KEYS`               | Require a bearer token from this list            |
| `cors`             | `ANY_AI_API_CORS_ORIGINS`       | Allowlisted browser origins (`*` allows any)     |
| `rateLimit`        | `ANY_AI_API_RATE_LIMIT_*`       | Per-client request cap with `Retry-After` on 429 |
| `bodyLimitBytes`   | `ANY_AI_API_BODY_LIMIT_BYTES`   | Request body cap (413 when exceeded)             |
| `requestTimeoutMs` | `ANY_AI_API_REQUEST_TIMEOUT_MS` | Abort slow requests (408 when exceeded)          |
| `trustProxy`       | `ANY_AI_API_TRUST_PROXY`        | Trust `x-forwarded-for` for rate-limit buckets   |

### Testing the web-access path

Real-site behaviour depends on the target site and on bot detection, so the
end-to-end test replays a chat site with a locally served page instead of
touching any provider website — CI never reaches Google or any AI site
directly. Run it locally with:

```bash
# Headed by default; needs browser-commander + an engine installed and a
# Chrome-family browser on the machine:
WEB_ACCESS_E2E=1 npm test
# Headless variant:
WEB_ACCESS_E2E=1 WEB_ACCESS_E2E_HEADLESS=1 npm test
```

Without `WEB_ACCESS_E2E=1` the test registers as a visible skip, so the
default suite and CI stay green without a browser.

## Roadmap

Every requirement of the product issue is delivered: the web-access provider
with shipped site descriptors, Telegram in both directions (the Bot API front
end and Telegram Web sessions for reaching popular bots), CLI coding agents
via agent-commander, Links Notation configuration, terms-of-service warnings,
and direct-API recommendations throughout. What remains is scoped with
rationale:

- Login-gated site descriptors (DeepSeek, Google AI Mode) cannot be shipped
  fully verified: the product never bypasses logins, so their composer and
  answer selectors need a one-time inspection in the headed window after a
  human signs in (the README documents the workflow). The mechanism that
  drives them is delivered and tested.
- Adoption of the remaining formal-ai associative technology stack runtime
  components (link stores, `lino-i18n`) targets Formal AI's knowledge-store
  product, while this package is a stateless gateway with no storage or i18n
  layer. Links Notation is already supported for configuration files,
  `lino-arguments` backs the release scripts, and browser-commander pulls
  `command-stream` from the stack.

## Project Structure

```
.
├── .changeset/           # Changeset configuration
├── .github/workflows/    # GitHub Actions CI/CD
├── .husky/               # Git hooks (pre-commit)
├── examples/             # Usage examples
│   └── universal-app/    # React + GitHub Pages + Electron + Capacitor app
├── scripts/              # Build and release scripts
├── src/                  # Source code
│   ├── index.js          # Main entry point
│   ├── index.d.ts        # TypeScript definitions
│   ├── server.js         # OpenAI-compatible HTTP server
│   ├── server.d.ts       # Server entry TypeScript definitions
│   ├── config.js         # Environment and config-file bootstrap
│   ├── config.d.ts       # Config entry TypeScript definitions
│   ├── links-notation.js # Links Notation (.lino) reader and writer
│   ├── telegram.js       # Telegram bot front end (Bot API over fetch)
│   ├── chat-completion.js # Chat completions validation and shaping
│   ├── responses.js      # Responses API validation and shaping
│   ├── embeddings.js     # Embeddings validation and shaping
│   ├── streaming.js      # SSE parsing and writing
│   └── providers/        # Registry, catalog, native providers, echo, web-access,
│                         # site descriptors, Telegram & agent-commander sessions, agent-commander
├── tests/                # Test files
├── .eslintrc.js          # ESLint configuration
├── .prettierrc           # Prettier configuration
├── bunfig.toml           # Bun configuration
├── deno.json             # Deno configuration
└── package.json          # Node.js package manifest
```

## Design Choices

### Multi-Runtime Support

This template is designed to work seamlessly with all major JavaScript runtimes:

- **Bun**: Primary runtime with highest performance, uses native test support (`bun test`)
- **Node.js**: Alternative runtime, uses built-in test runner (`node --test`)
- **Deno**: Secure runtime with built-in TypeScript support (`deno test`)

The [test-anywhere](https://github.com/link-foundation/test-anywhere) framework provides a unified testing API that works identically across all runtimes.

### Package Manager Agnostic

While `package.json` is the source of truth for dependencies, the template supports:

- **bun**: Primary choice, uses `bun.lockb`
- **npm**: Uses `package-lock.json`
- **yarn**: Uses `yarn.lock`
- **pnpm**: Uses `pnpm-lock.yaml`
- **deno**: Uses `deno.json` for configuration

Note: `package-lock.json` is not committed by default to allow any package manager.

### Universal App Example

The template includes `examples/universal-app`, a Vite React app that imports
`add` and `multiply` from `src/index.js` and renders a visual calculator UI.
The same static build is used by:

- GitHub Pages (`npm run example:web:build`)
- Electron desktop packaging (`npm run example:desktop:package`)
- Capacitor Android/iOS sync (`npm run example:mobile:sync`)

The example app has its own `package.json` and lockfile so template users can
opt into the frontend stack without adding React, Electron, or Capacitor to the
library package itself.

See [examples/universal-app/README.md](examples/universal-app/README.md) for
local web, desktop, Android, and iOS testing instructions.

### Code Quality

- **ESLint**: Configured with recommended rules + Prettier integration
- **Prettier**: Consistent code formatting
- **Husky + lint-staged**: Pre-commit hooks ensure code quality
- **File size limit**: Files must stay under 1500 lines for maintainability (enforced via ESLint and CI)

### Release Workflow

The release workflow uses [Changesets](https://github.com/changesets/changesets) for version management:

1. **Creating a changeset**: Run `bun run changeset` to document changes
2. **PR validation**: CI checks for valid changeset in each PR
3. **Automated versioning**: Merging to `main` triggers version bump
4. **npm publishing**: Automated via OIDC trusted publishing (no tokens needed)
5. **Optional Docker Hub publishing**: When configured, waits for the exact npm version and tags the Docker image with that version
6. **GitHub releases**: Auto-created with formatted release notes

> **First release of a brand-new package**: OIDC trusted publishing cannot
> create a package that does not exist yet (the first publish fails with
> `E404`, because a trusted publisher can only be configured for an existing
> package). To bootstrap, add a repository secret named `NPM_TOKEN` (a
> granular/automation token with publish access). The release workflow passes
> it as `NODE_AUTH_TOKEN` automatically. Once the package exists and OIDC
> trusted publishing is configured on npmjs.com, the token becomes optional and
> can be removed.

#### Manual Releases

Two manual release modes are available via GitHub Actions:

- **Instant release**: Immediately bump version and publish
- **Changeset PR**: Create a PR with changeset for review

### CI/CD Pipeline

The GitHub Actions workflow (`.github/workflows/release.yml`) implements a fast-fail pipeline:

**Fast checks** (~7-30s each, run first for fastest feedback):

1. **Test compilation**: Syntax-checks all `.mjs` files with `node --check`
2. **Lint, format & secrets scan**: ESLint, Prettier, jscpd, and [secretlint](https://github.com/secretlint/secretlint) for credential leak detection
3. **File line limits**: Enforces the 1500-line limit on JavaScript (`.js`, `.mjs`, `.cjs`) and Markdown (`.md`) files plus `release.yml`
4. **Changeset check**: Validates PR has exactly one changeset (added by that PR)
5. **Version check**: Blocks manual version changes in `package.json`
6. **Documentation validation**: Checks required doc files (doc line limits are enforced by the file line limits check)

**Slow checks** (only run after all fast checks pass):

7. **Test matrix**: 3 runtimes × 3 OS = 9 test combinations
8. **Broken link checks**: Validates all links in Markdown/HTML files (separate workflow)

**Release** (on merge to main):

9. **Changeset merge**: Combines multiple pending changesets at release time
10. **Release**: Automated versioning and npm publishing
11. **Optional Docker publish**: Publishes Docker Hub `latest` and npm-version tags after the npm package is visible

#### Reasonable Timeouts

Every CI job declares an explicit `timeout-minutes` so hung steps fail
in minutes instead of reaching the GitHub Actions default of six hours.
Fast checks use 5-10 minute caps, release jobs use 50 minutes, and the
link checker uses 10 minutes for external network variance.

That cap is a backstop, never the deadline: GitHub reports a job it
kills as **cancelled**, not **failed**. Long steps therefore own an
explicit budget via `scripts/run-with-budget-warning.sh`, which warns at
70% of the budget and fails the step with exit code 124 when it expires.
See [CI-TIMEOUT-BUDGETS.md](docs/CI-TIMEOUT-BUDGETS.md).

Individual tests are also capped inside supported runners:
`npm test` runs `node --test --test-timeout=30000`, and the CI Bun
runner uses `bun test --timeout 30000`. Both bound a _single test_, not
the suite, which is why the suite budget above exists. Deno does not
provide a single global per-test timeout flag, so Deno tests are
protected by their step budget and the matrix job backstop.

See [BEST-PRACTICES.md](docs/BEST-PRACTICES.md) for detailed explanations of each practice.

#### Hosted Runner Capacity

GitHub sometimes cannot hand out a hosted runner, most often macOS arm64. It
then gives up with "The job was not acquired by Runner of type hosted even
after multiple attempts", and the job ends cancelled or failed with no runner
and no steps. No code ran, so the template treats it as infrastructure:

- Every `Pipeline Status` gate stays red, because nothing was tested, and adds
  a `Hosted runner not acquired` annotation naming those jobs. The gates get
  `actions: read` to list the run's jobs.
- `.github/workflows/rerun-unacquired.yml` (`scripts/rerun-unacquired.mjs`)
  reruns the failed jobs of such a run, and with them the gates and the
  release, at most twice. It never reruns a run in which a job failed after
  running steps, a run someone already reran, or a run a newer run of the same
  branch supersedes. `workflow_run` only fires for this file on the default
  branch.

The macOS legs stay required: a release is only published when every runtime
on every OS passed. If a fork does not need macOS to release, it can mark the
leg `continue-on-error`, at the cost of `needs.test.result` reporting success
when that leg fails.

#### Robust Changeset Handling

The CI/CD pipeline is designed to handle concurrent PRs gracefully:

- **PR Validation**: Only validates changesets **added by the current PR**, not pre-existing ones from other merged PRs. This prevents false failures when multiple PRs merge before a release cycle completes.

- **Release-time Merging**: If multiple changesets exist when releasing, they are automatically merged into a single changeset with:
  - The highest version bump type (major > minor > patch)
  - All descriptions preserved in chronological order

This design decouples PR validation from the need to pull changes from the default branch, reducing conflicts and ensuring that even if CI/CD fails, all unpublished changesets will still get published when the error is resolved.

### Deploying the example app

The `example-app.yml` workflow deploys the universal example app to GitHub
Pages on every push to `main`. Before the first run on `main` in a new
repository created from this template, open **Settings → Pages** and set
**Source = GitHub Actions**. This is a one-time manual step and cannot be
configured from a workflow because the Pages source defaults to
_Deploy from a branch_. Without it, the `pages-deploy` job fails with
`Get Pages site failed` or a permanent `Creating the Pages deployment failed`
error. After flipping the source, the workflow
provisions the Pages site on its first run.

### Auto-regenerated preview screenshots

The same `example-app.yml` workflow contains a `preview-regen` job that boots
the built example app in a headless Chromium via
[`browser-commander`](https://www.npmjs.com/package/browser-commander) +
Playwright and writes fresh screenshots to
`docs/screenshots/example-app/example-app-{locale}-{theme}.png` on every
push to `main` (and on `workflow_dispatch`). Any drift is committed back to
`main` so README/site images never go stale between releases. Screenshot-only
pushes do not match this workflow's path filter, while a protected-branch
fallback PR remains eligible for its required checks. The job runs in the
official Playwright container with the browser already installed, avoiding CI
stalls from live Chromium downloads.

The same script is available locally:

```bash
npm install --prefix examples/universal-app
npm run example:web:preview-images
# Verbose probe of <html data-theme>, <html lang>, and PNG signatures:
PREVIEW_VERBOSE=1 npm run example:web:preview-images
```

The matrix defaults to `{en, ru} × {light, dark}`. The shipped example app
has no localization or theme toggle yet, so every cell currently renders
the same UI — when a fork adds either, the matrix produces real per-cell
variants without script edits.

### Broken Link Checker

The link checker workflow (`.github/workflows/links.yml`) validates all links in Markdown and HTML files:

1. **Detection**: Uses [lychee](https://github.com/lycheeverse/lychee-action) to scan all `*.md` and `*.html` files
2. **Web Archive fallback**: For any broken links found, automatically checks the [Wayback Machine](https://web.archive.org) for archived versions
3. **Actionable suggestions**: Reports one of three outcomes for each broken link:
   - **Archived**: Suggests the Web Archive URL as a replacement
   - **Not archived**: Clearly reports the link is unrecoverable
4. **Scheduled checks**: Runs weekly to catch links that break over time (even if no files changed)
5. **Issue creation**: On scheduled runs, creates a GitHub Issue with the full broken links report

Add regex patterns to `.lycheeignore` to exclude URLs from checks (e.g., local dev URLs, example.com, known rate-limited sites).

## Configuration

### API Server and Providers

`startServer` accepts:

| Option             | Default     | Description                                           |
| ------------------ | ----------- | ----------------------------------------------------- |
| `registry`         | required    | Provider registry created by `createProviderRegistry` |
| `port`             | `3000`      | Port to bind; `0` picks a free ephemeral port         |
| `host`             | `127.0.0.1` | Hostname to bind; use `0.0.0.0` to expose publicly    |
| `apiKeys`          | none        | Client bearer keys the server requires                |
| `cors`             | `false`     | Allowed browser origins, or `['*']`                   |
| `rateLimit`        | none        | `{ max, windowMs }` per-client request cap            |
| `bodyLimitBytes`   | 1 MB        | Request body limit                                    |
| `requestTimeoutMs` | 120000      | Abort slow requests                                   |
| `trustProxy`       | `false`     | Trust `x-forwarded-for` for rate-limit buckets        |
| `logger`           | `false`     | Structured JSON request/shutdown logs                 |
| `fallbacks`        | none        | Per-model fallback chains (also settable in config)   |

`createOpenAiCompatibleProvider` accepts:

| Option    | Description                                                              |
| --------- | ------------------------------------------------------------------------ |
| `baseUrl` | Endpoint root, e.g. `https://api.openai.com/v1` (required)               |
| `apiKey`  | Bearer token sent as the `Authorization` header                          |
| `headers` | Extra request headers                                                    |
| `models`  | Static model list; when omitted, models are discovered via `GET /models` |
| `fetch`   | fetch implementation, useful for testing                                 |

`createWebAccessProvider` accepts:

| Option   | Description                                                                    |
| -------- | ------------------------------------------------------------------------------ |
| `name`   | Provider name clients address by model (required)                              |
| `models` | Static model list (required unless the site exposes discovery)                 |
| `ask`    | `(prompt) => Promise<string \| { content, finishReason?, usage? }>` (required) |

`launchWebAccessSession` accepts:

| Option         | Default                    | Description                                                                                  |
| -------------- | -------------------------- | -------------------------------------------------------------------------------------------- |
| `site`         | required                   | `url`, `composer`, optional `submit`, `answer`/`readAnswer`, `readyTimeout`, `answerTimeout` |
| `engine`       | `playwright`               | browser-commander engine                                                                     |
| `channel`      | `chrome`                   | Installed Chrome-family channel                                                              |
| `headless`     | `false`                    | Headed by default so a human can solve logins and CAPTCHAs in the window                     |
| `userDataDir`  | browser-commander default  | Persistent profile so a login survives restarts                                              |
| `restrictions` | `['basic-password-store']` | browser-commander launch restrictions; `[]` opts out of the KWallet bypass                   |
| `verbose`      | `false`                    | browser-commander verbose logging                                                            |

`createTelegramBot` accepts:

| Option           | Default            | Description                                                               |
| ---------------- | ------------------ | ------------------------------------------------------------------------- |
| `token`          | required           | Bot token from @BotFather (also passed to the default client)             |
| `complete`       | required           | `(text, update) => Promise<string \| { content }>` answering each message |
| `client`         | built from `token` | Prebuilt client from `createTelegramClient`; inject `fetch` for tests     |
| `pollTimeout`    | `30`               | Long-poll timeout in seconds                                              |
| `allowedUpdates` | `['message']`      | Update kinds to receive                                                   |
| `backoffMs`      | `1000`             | Initial retry delay after poll errors, doubled up to 30s                  |
| `onError`        | reply in chat      | `(error, update)` hook; the default sends the failure back to the chat    |

`createGatewayBotComplete` accepts:

| Option         | Description                                            |
| -------------- | ------------------------------------------------------ |
| `registry`     | Provider registry (required)                           |
| `model`        | Model identifier the bot serves (required)             |
| `fallbacks`    | Fallback model identifiers, or a model-keyed chain map |
| `systemPrompt` | System message prepended to every chat turn            |

`createTelegramWebhookHandler` accepts `token`, `complete`, `secretToken`
(expected `X-Telegram-Bot-Api-Secret-Token` header), `client`, and `onError`,
and returns `handleUpdate(update, { headers })` plus `setWebhook` /
`deleteWebhook`.

`launchAgentCommanderSession` accepts:

| Option             | Description                                                                        |
| ------------------ | ---------------------------------------------------------------------------------- |
| `tool`             | Agent tool: `claude`, `codex`, `opencode`, `qwen`, `gemini`, or `agent` (required) |
| `workingDirectory` | Project directory the agent runs in                                                |
| `model`            | Model alias or exact id; omit to let the CLI choose                                |
| `readOnly`         | Enforce the tool's read-only planning mode                                         |
| `isolation`        | `none`, `screen`, or `docker`                                                      |
| `timeoutMs`        | Overall deadline for one run                                                       |
| `closeTimeoutMs`   | Grace period when stopping a run that stays alive                                  |

### Updating Package Name

This repository publishes `@link-assistant/any-ai-api`. When adopting the
template for another package, replace the name in `package.json` and the
matching `package-lock.json` entries, and in the frontmatter of any pending
files under `.changeset/`. Release scripts derive the package name from
`package.json` at runtime, so no script-level package-name constants need to
be edited during template adoption.

### Protected-Branch Release Pull Requests

If `main` requires pull requests and the `Pipeline Status` check, the release
and instant-release jobs can use their built-in `GITHUB_TOKEN` to open a release
PR. Enable **Allow GitHub Actions to create and approve pull requests** in
repository Actions settings. The helper verifies that the version commit is a
direct child of the validated workflow SHA and contains only package metadata
and consumed changesets. It then creates a successful `Pipeline Status` check
on that exact commit, linked to the validating run, waits for every required
check, and merges the PR only after they pass. The release jobs alone receive
`checks: write`. Set `RELEASE_METADATA_PATHS` to a comma-separated list of
additional exact metadata paths for other package layouts.

An optional `RELEASE_PR_TOKEN` secret keeps the existing dedicated-token path
and takes precedence when set. Give that actor Contents and Pull requests write
access and Checks read access. The manual changeset-PR and generated-preview
paths still require the dedicated token. A short-lived GitHub App installation
token can be wired to the same inputs instead of a PAT.

### Optional Docker Hub Publishing

Docker publishing is disabled by default. To enable it for a project that ships
a Docker image, add a `Dockerfile` and configure these GitHub Actions settings:

| Setting              | Type               | Description                                                                           |
| -------------------- | ------------------ | ------------------------------------------------------------------------------------- |
| `DOCKERHUB_IMAGE`    | Variable           | Docker Hub image name, for example `namespace/image`. This enables Docker publishing. |
| `DOCKERHUB_USERNAME` | Variable           | Docker Hub username used by `docker/login-action`.                                    |
| `DOCKERHUB_TOKEN`    | Secret             | Docker Hub access token used for registry authentication.                             |
| `DOCKER_CONTEXT`     | Variable, optional | Docker build context. Defaults to `.`.                                                |
| `DOCKERFILE`         | Variable, optional | Dockerfile path. Defaults to `./Dockerfile`.                                          |

When enabled, the release workflow waits until the exact published npm version
is visible in the npm registry, then publishes Docker Hub tags for `latest` and
that same version. The Docker build also receives `NPM_PACKAGE_VERSION` as a
build argument so Dockerfiles can install the matching published package.

### ESLint Rules

Customize ESLint in `eslint.config.js`. Current configuration:

- ES Modules support
- Prettier integration
- No console restrictions (common in CLI tools)
- Strict equality enforcement
- Async/await best practices
- **Strict unused variables rule**: No exceptions - all unused variables, arguments, and caught errors must be removed (no `_` prefix exceptions)

### Prettier Options

Configured in `.prettierrc`:

- Single quotes
- Semicolons
- 2-space indentation
- 80-character line width
- ES5 trailing commas
- LF line endings

## Scripts Reference

| Script                               | Description                                           |
| ------------------------------------ | ----------------------------------------------------- |
| `bun test --timeout 30000`           | Run tests with Bun and a 30s per-test cap             |
| `npm test`                           | Run tests with Node.js and a 30s per-test cap         |
| `bun run lint`                       | Check code with ESLint                                |
| `bun run lint:fix`                   | Fix ESLint issues automatically                       |
| `bun run format`                     | Format code with Prettier                             |
| `bun run format:check`               | Check formatting without changing files               |
| `bun run check`                      | Run all checks (lint + format)                        |
| `npm run example:web:dev`            | Start the universal app Vite dev server               |
| `npm run example:web:build`          | Build the universal app static web bundle             |
| `npm run example:web:preview-images` | Regenerate preview screenshots via browser-commander  |
| `npm run example:desktop:package`    | Package the Electron desktop app locally              |
| `npm run example:mobile:sync`        | Build and sync the app bundle into Capacitor projects |
| `bun run changeset`                  | Create a new changeset                                |

## Contributing

See [CONTRIBUTING.md](docs/CONTRIBUTING.md) for detailed contribution guidelines.

Quick steps:

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/my-feature`
3. Make your changes
4. Create a changeset: `bun run changeset`
5. Commit your changes (pre-commit hooks will run automatically)
6. Push and create a Pull Request

## Best Practices

This template implements CI/CD best practices for AI-driven development. See [BEST-PRACTICES.md](docs/BEST-PRACTICES.md) for details on:

- File size limits for AI readability
- Automated formatting and linting
- Multi-runtime and cross-platform testing
- Changeset-based versioning
- Concurrency control for CI/CD pipelines

## License

[Unlicense](LICENSE) - Public Domain
