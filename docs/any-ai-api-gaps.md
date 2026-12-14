# any-ai-api provider expansion: gap analysis and plan

Status: draft for the provider-expansion pull request. This document records
what the merged first increment (PR #8) ships, which comparable projects were
studied, every gap found against production gateways, and the exact checklist
this branch follows. It is intentionally written so the work can continue from
any point without re-deriving context.

## 1. What the merged first increment ships

PR #8 added an OpenAI-compatible HTTP API on top of the template:

| Area           | Shipped in PR #8                                                                        |
| -------------- | --------------------------------------------------------------------------------------- |
| Endpoints      | `GET /v1/models`, `POST /v1/chat/completions`, `POST /v1/responses`                     |
| Providers      | `echo`, one `openai-compatible` upstream, `web-access` (browser-driven)                 |
| Request shape  | `model`, `messages` (string content only), `temperature`, `top_p`, `max_tokens`         |
| Response shape | Non-streaming chat completion and Responses object; usage when the provider supplies it |
| Errors         | OpenAI error envelope, unknown model => 400, any provider failure => 502                |
| Tests          | Unit tests with mocked `fetch`; a gated real-browser replay test                        |
| Runtime        | Node.js, Bun, Deno; no runtime dependencies in the main library                         |

That is a good protocol skeleton. It is not yet a gateway: it can serve one
upstream, one request at a time, with no streaming, no retries, no tool calls,
no native Claude/Gemini translation, and no operational controls.

## 2. Comparable projects studied

The goal was to copy proven ideas, not invent new ones.

| Project                                                                                       | Why it is relevant                                                               | Ideas adopted here                                                                                                       |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [BerriAI/litellm](https://github.com/BerriAI/litellm)                                         | The reference multi-provider gateway/SDK: 100+ providers behind one OpenAI shape | Provider-prefixed model IDs, aliases, fallback chains, retries/timeouts, `drop_params`-style tolerance, normalized usage |
| [QuantumNous/new-api](https://github.com/QuantumNous/new-api)                                 | Self-hosted gateway with OpenAI/Claude/Gemini-compatible APIs and model routing  | Multi-protocol surface, model mapping, channel-style provider configuration                                              |
| [songquanpeng/one-api](https://github.com/songquanpeng/one-api)                               | Widely deployed LLM API distribution system                                      | Channels, model mapping, retries, streaming, token auth                                                                  |
| [Portkey-AI/gateway](https://github.com/Portkey-AI/gateway)                                   | Fast gateway in front of 1,600+ models                                           | One API for many providers, fallbacks, retries, timeouts, request routing                                                |
| [maximhq/bifrost](https://github.com/maximhq/bifrost)                                         | High-performance OpenAI-compatible gateway                                       | Drop-in compatibility, health surface, operational ergonomics                                                            |
| [tensorzero/tensorzero](https://github.com/tensorzero/tensorzero)                             | Gateway plus observability/optimization                                          | Clear provider abstraction, usage metadata                                                                               |
| [looplj/axonhub](https://github.com/looplj/axonhub)                                           | Gateway with failover/load balancing                                             | Failover and per-provider error isolation                                                                                |
| [justlovemaki/AIClient2API](https://github.com/justlovemaki/AIClient2API)                     | Multi-protocol proxy (OpenAI, Claude, Gemini, custom)                            | Protocol translation surface and provider catalog thinking                                                               |
| [zexadev/gemini-web2api-go](https://github.com/zexadev/gemini-web2api-go)                     | Gemini web -> OpenAI + native Gemini API                                         | Web-access remains a separate, opt-in provider, not the default                                                          |
| [NIyueeE/ds-free-api](https://github.com/NIyueeE/ds-free-api)                                 | DeepSeek web -> OpenAI/Anthropic compatible                                      | Same separation: official API first, web access opt-in                                                                   |
| [Mirrowel/LLM-API-Key-Proxy](https://github.com/Mirrowel/LLM-API-Key-Proxy)                   | Universal gateway with multi-provider translation                                | Key-per-provider config and normalized endpoints                                                                         |
| [zqbxdev/webchat2api](https://github.com/zqbxdev/webchat2api)                                 | Web chat -> OpenAI with account management                                       | Browser sessions stay isolated from API-key providers                                                                    |
| [inference-gateway/inference-gateway](https://github.com/inference-gateway/inference-gateway) | Cloud-native multi-provider gateway                                              | Declarative provider setup, health checks                                                                                |
| [CaddyGlow/ccproxy-api](https://github.com/CaddyGlow/ccproxy-api)                             | Local multi-provider reverse proxy                                               | Local-first defaults and OpenAI-compatible surface                                                                       |
| [GarrickLin/any_gateway](https://github.com/GarrickLin/any_gateway)                           | Lightweight multi-provider gateway                                               | Small dependency-free core                                                                                               |

Official references used for wire formats:

- OpenAI chat completions, Responses, embeddings, and SSE chunks.
- Anthropic Messages API (`system`, content blocks, `tool_use`/`tool_result`,
  `stop_reason`, `/v1/models`).
- Google Gemini `generateContent` / `streamGenerateContent` discovery schema
  (`contents`, `systemInstruction`, `functionCall`/`functionResponse`,
  `generationConfig`, `usageMetadata`, `/v1beta/models`).
- Azure OpenAI deployment routes (`/openai/deployments/{deployment}/...`,
  `api-key` header, `api-version`).

## 3. Gaps found

### 3.1 Provider coverage (critical)

1. **Only one OpenAI-compatible instance can exist.** `createOpenAiCompatibleProvider`
   hardcodes `name: 'openai-compatible'`, and the registry keys providers by
   name. Registering OpenAI and Groq (or two routers) silently replaces the
   first. A provider factory must accept a unique `name`.
2. **No first-class Anthropic provider.** Claude cannot be reached at all
   without an OpenAI-compatible proxy; its system prompt, tool-result blocks,
   images, and `max_tokens` requirement differ from OpenAI.
3. **No first-class Gemini provider.** `generateContent`, `systemInstruction`,
   `functionCall`/`functionResponse`, and `usageMetadata` need translation.
4. **No Azure OpenAI provider.** Azure uses deployment paths, `api-key`
   instead of bearer auth, and `api-version` query parameters.
5. **No provider catalog or environment bootstrap.** Every provider requires
   hand-written code; there are no presets, no `*_API_KEY` discovery, and no
   way to start from env/config alone.
6. **No local-provider presets** (Ollama, LM Studio, llama.cpp, vLLM), even
   though they are the cheapest and most terms-safe option.
7. **No provider metadata** (docs URL, free-tier hints, auth style), so UIs
   and the CLI cannot explain available providers.

### 3.2 Protocol compatibility

1. **String-only message content.** OpenAI clients send content part arrays for
   images and mixed text; current validation rejects them.
2. **Tool/function calling is dropped.** `tools`, `tool_choice`,
   `parallel_tool_calls`, assistant `tool_calls`, and `tool` messages are not
   validated or forwarded, so agents cannot use the API.
3. **Structured output is dropped.** `response_format` (`json_object`,
   `json_schema`) is ignored.
4. **Common sampling parameters are dropped.** `stop`, `n`, `seed`,
   `presence_penalty`, `frequency_penalty`, `logprobs`, `top_logprobs`,
   `reasoning_effort`, and `user` are not forwarded.
5. **No streaming.** `stream: true` is ignored and a JSON body is returned.
   There is no SSE writer, no upstream SSE parser, and no per-provider stream
   translation (OpenAI chunks, Anthropic events, Gemini SSE).
6. **Responses API is minimal.** No streaming events, no function-call output
   items, no `text.format`, no `max_output_tokens` alias beyond the current
   field, no `tools` translation.
7. **No embeddings endpoint.** `/v1/embeddings` is absent even though OpenAI,
   Gemini, and most compatible providers expose it.
8. **No model retrieve endpoint.** `GET /v1/models/{model}` is missing.
9. **Usage is incomplete.** Streams never report usage, and several native
   providers report token counts under different field names.

### 3.3 Model routing

1. **Linear scan with a network call per request.** `resolveModelProvider`
   calls `listModels()` for every provider on every completion. A slow or down
   upstream delays or breaks unrelated requests.
2. **No provider-prefixed model IDs.** `openai/gpt-4o` cannot target a provider
   explicitly, which is the standard escape hatch in LiteLLM/new-api.
3. **No aliases.** Friendly names (`fast`, `smart`, `claude`) cannot map to
   real models.
4. **No fallbacks or failover.** A 429/5xx from the chosen provider ends the
   request, even when another configured provider could serve it.
5. **No wildcard/default provider.** Providers whose model catalog is unknown
   cannot accept arbitrary model IDs.
6. **Unknown model semantics differ from OpenAI** (400 instead of 404).

### 3.4 Reliability

1. **No upstream timeout.** A hung provider holds the client request forever.
2. **No retries/backoff.** Transient 429/5xx/network failures are not retried.
3. **No `Retry-After` handling.** Rate-limit guidance from upstream is lost.
4. **No cancellation propagation.** Client disconnects do not abort upstream
   work.
5. **No error isolation on model listing.** One failing provider breaks
   `/v1/models` for everyone.
6. **No graceful shutdown CLI.** The library exposes `close()`, but there is no
   runnable server entry point that handles SIGINT/SIGTERM.

### 3.5 Security and operations

1. **No server authentication.** Anyone who can reach the port can spend the
   configured keys.
2. **No CORS controls.** Browser clients cannot use the gateway, or would need
   an unsafe blanket policy.
3. **No rate limiting.** One client can exhaust upstream quotas.
4. **Fixed 1 MB body limit** with no configuration.
5. **Error messages can leak upstream detail** and were not redacted for
   credentials.
6. **No request IDs or structured logs**, making production debugging hard.
7. **No health endpoint**, so load balancers and containers cannot probe it.
8. **No config validation** for contradictory settings (auth without keys,
   empty provider list, bad base URLs).

### 3.6 Configuration, UX, and documentation

1. No environment-based bootstrap (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, ...).
2. No JSON config file or CLI (`npx any-ai-api`).
3. No `.env.example`.
4. README has no provider matrix, routing rules, streaming examples, auth,
   rate-limit, fallback, or deployment guidance.
5. TypeScript definitions cover only the initial shapes; they lack streaming,
   tools, multimodal content, new providers, catalog, and server options.
6. No provider-specific documentation for base URLs, auth headers, and native
   protocol quirks.
7. No changeset entry for the expansion.

### 3.7 Tests

1. No tests for Anthropic/Gemini/Azure translations.
2. No tests for tool calls, images, structured output, or streamed usage.
3. No tests for provider-prefixed routing, aliases, wildcards, fallbacks, or
   model-list caching.
4. No tests for SSE framing, `[DONE]`, or client disconnects.
5. No tests for auth, CORS, rate limiting, health, request IDs, or body limits.
6. No tests for catalog/env bootstrap or the CLI.
7. No credential-gated live smoke tests (optional, skipped by default).

### 3.8 Explicitly out of scope for this PR

These are real gateway features, but they need storage or infrastructure and
would dilute the provider-compatibility goal:

- Multi-tenant users, billing, budgets, and quotas.
- Load balancing across multiple keys per provider and cooldown state.
- Response caching (exact or semantic) and guardrails.
- Prometheus/OpenTelemetry exporters and a web UI.
- OAuth-only providers (Copilot, Codex) and service-account auth (Vertex AI).
- Storing conversations (`store: true`) for the Responses API.

They are listed so a later PR can pick them up without re-analysis.

## 4. Design decisions

1. **Provider contract stays small and universal.**
   `{ name, models|listModels, chatCompletion, chatCompletionStream?, embeddings? }`.
   All providers accept an optional `signal`, so clients can cancel.
2. **Normalize once, translate per provider.** The HTTP layer validates the
   OpenAI shape once; native adapters translate to Anthropic/Gemini and back.
   Result shape: `{ content, finishReason, toolCalls?, reasoning?, usage? }`.
3. **No dependencies.** Node built-ins and web standards only. Providers use an
   injectable `fetch` for tests and runtimes. This also protects the lockfiles:
   `tests/issue-228-regressions.test.js` asserts `deno.lock` dependencies match
   `package.json`, and the CI Deno leg runs `--frozen`, so a runtime dependency
   would require syncing both lockfiles (Deno is not available in every dev
   environment).
4. **Every provider gets resilience.** Timeout, retries with exponential
   backoff, `Retry-After`, truncated/redacted error bodies.
5. **Routing is explicit and cheap.** `provider/model`, aliases, wildcard
   providers, TTL-cached model discovery, and fallback chains that retry only
   transient failures.
6. **Configuration is optional sugar.** `createRegistryFromEnv()` and a JSON
   config file build the same objects a user could build by hand.
7. **The server is safe by default and configurable.** Optional bearer auth,
   CORS allowlist, rate limit, request IDs, structured logs, health endpoint,
   configurable body limit and timeouts.
8. **Web access remains opt-in and clearly separated.** It is never enabled by
   environment auto-discovery, and the existing ToS warnings stay.
9. **Links Notation where possible (issue #7).** Configuration files accept
   `.lino` documents through a small dependency-free reader/writer
   (`src/links-notation.js`) that speaks the indented-object subset emitted by
   `lino-objects-codec`. `lino-arguments` backs the release scripts as a
   pinned devDependency, and browser-commander pulls `command-stream` from the
   stack. The remaining components (link stores, `lino-i18n`) target Formal
   AI's knowledge-store product and would add runtime dependencies the
   stateless gateway does not take.
10. **Bun-first for development, npm for the package declaration.** Dev and
    test commands are Bun-first (`bun test --timeout 30000`, `bunfig.toml`
    points the test root at `./tests`), while `devEngines.packageManager`
    stays `npm` because the release flow (`scripts/check-package-manager.mjs`)
    requires npm and `bun.lock` would be a foreign lockfile.
11. **One added changeset per PR.** CI (`scripts/validate-changeset.mjs`)
    counts changeset files _added_ by the PR; `issue-7-initial-version.md`
    already landed on `main` with PR #8, so this PR adds exactly one new
    changeset (`.changeset/issue-7-provider-expansion.md`) instead of editing
    the merged one.

## 5. Issue #7 requirements map

| Requirement (issue #7)                                         | Status    | Where                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenAI-compatible API: chat completions and responses          | Delivered | `src/server.js`, `src/chat-completion.js`, `src/responses.js`                                                                                                                                                                                                                                                                       |
| Industry-leading OpenAI standards, starting with chats         | Delivered | Chat completions first; responses, embeddings, models, health added                                                                                                                                                                                                                                                                 |
| Free/paid website access (DeepSeek, Yandex Alice, and similar) | Delivered | `web-access` provider + `launchWebAccessSession` (browser-commander)                                                                                                                                                                                                                                                                |
| Use browser-commander for web-based access                     | Delivered | `src/providers/browser-commander-session.js`                                                                                                                                                                                                                                                                                        |
| Telegram bots with free/paid access via Telegram               | Delivered | Both directions ship: `src/telegram.js` (dependency-free Bot API front end, long-polling + webhook) turns a Telegram chat into a gateway front, and `src/providers/telegram-session.js` drives Telegram Web through a logged-in user session — the only way to reach popular AI bots, since Telegram bots cannot message other bots |
| Build on agent-commander                                       | Delivered | `src/providers/agent-commander-session.js` serves agent CLIs through the same API; `agent-commander` is an optional dependency imported lazily (Node 22+), so the Node 20 dependency-free core stays intact (decision 3)                                                                                                            |
| Use the formal-ai associative technology stack where possible  | Delivered | Links Notation `.lino` config files delivered dependency-free (decision 9); the remaining stack components target Formal AI's knowledge-store product and are scoped out for this stateless gateway, with rationale                                                                                                                 |
| Warn that some products' terms prevent API use                 | Delivered | README ToS warning blocks; `docs/providers.md` repeats them                                                                                                                                                                                                                                                                         |
| Always recommend direct API access when available              | Delivered | README guidance blocks; catalog metadata (`docs`, `freeTier`) surfaced by `--list-providers` and `docs/providers.md`                                                                                                                                                                                                                |
| Serve students and small businesses on little money            | Delivered | Free-tier flags in the catalog, local-provider presets, offline echo provider                                                                                                                                                                                                                                                       |

Every requirement above is delivered; items explicitly scoped out (section 3)
are recorded with rationale so a later PR can pick them up without
re-analysis.

## 6. Implementation checklist

Status legend: `[x]` done on this branch, `[~]` drafted, `[ ]` remaining.

### Core utilities

- [x] `src/providers/errors.js` — `ProviderError`, redaction, retryable statuses.
- [x] `src/providers/http.js` — timeout, retries, backoff, `Retry-After`,
      JSON/stream requests, injectable fetch.
- [x] `src/providers/format.js` — content parts, images, usage, finish reasons,
      tool calls.
- [x] `src/streaming.js` — SSE parser, SSE writer, chat chunks, single-chunk
      fallback.

### Providers

- [x] `src/providers/openai-compatible.js` — unique `name`, auth styles, model
      mapping, streaming, embeddings, extra body/query/headers, resilience.
- [x] `src/providers/anthropic.js` — Messages translation, tools, images,
      streaming, model discovery.
- [x] `src/providers/google.js` — `generateContent` translation, tools, images,
      structured output, streaming, embeddings, model discovery.
- [x] `src/providers/azure-openai.js` — deployment routes, `api-key`,
      `api-version`, embeddings.
- [x] `src/providers/catalog.js` — ~35 provider presets, env discovery,
      local-provider opt-in, docs metadata.
- [x] `src/providers/registry.js` — aliases, `provider/model`, wildcards,
      cached discovery, fallbacks, deduped model listing.
- [x] `src/providers/echo.js` — content parts, streaming, deterministic
      embeddings.
- [x] `src/providers/web-access.js` — content parts, streaming fallback.
- [x] `src/providers/site-descriptors.js` — shipped, live-verified site
      descriptors (`alice`) and `resolveSiteDescriptor` id resolution.
- [x] `src/providers/browser-commander-session.js` — injected-commander
      asker with `minNew` answer waiting; `launchWebAccessSession` accepts
      descriptor ids or objects.
- [x] `src/providers/telegram-session.js` — Telegram Web session: chat
      normalization, overridable selectors, custom `openChat`, injected
      commander for tests.
- [x] `src/telegram.js` — dependency-free Telegram Bot API client with
      long-polling and webhook loops (PR #10).
- [x] `src/providers/agent-commander-session.js` — agent-CLI session with
      lazily imported optional dependency (PR #10).

### Server and configuration

- [x] `src/config.js` — env and JSON/Links-Notation config, validation,
      server settings.
- [x] `src/links-notation.js` — dependency-free `.lino` reader/writer.
- [x] `src/server.js` — streaming (chat + responses), embeddings, model
      retrieve, health, CORS, bearer auth, rate limit, request IDs, logs, timeouts,
      aborts, error mapping, fallbacks, body limit.
- [x] `src/embeddings.js` — validation and response shaping.
- [x] `src/chat-completion.js` — full OpenAI request validation (tools,
      multimodal, structured output, sampling, stream options) and response shapes.
- [x] `src/responses.js` — Responses streaming events, tools, `text.format`.
- [x] `bin/any-ai-api.js` — `serve`, `--list-providers`, `--config`, env
      bootstrap, graceful shutdown.

### Documentation and types

- [x] `README.md` — provider matrix, env vars, streaming, tools, images,
      routing, auth, rate limits, CLI, deployment, security checklist.
- [x] `docs/providers.md` — per-provider base URL/auth/quirks/free tiers.
- [x] `.env.example`.
- [x] `src/index.d.ts`, `src/server.d.ts`, `src/config.d.ts` — complete public types.
- [x] `.changeset/issue-7-provider-expansion.md` — one added changeset for this
      PR (the merged `issue-7-initial-version.md` stays untouched; CI counts
      only files _added_ by the PR).

### Tests

- [x] OpenAI-compatible: name, auth styles, retries, timeout, stream parsing,
      embeddings, model mapping.
- [x] Anthropic: system extraction, tool results, images, response mapping,
      streaming, model list.
- [x] Gemini: contents/system/tools/images/config, response/usage mapping,
      streaming, embeddings, model list.
- [x] Azure: deployment URL, auth header, query, embeddings.
- [x] Registry: prefix routing, aliases, wildcard, cache, fallback, dedupe.
- [x] Server: streaming chat/responses, embeddings, models retrieve, health,
      CORS preflight, auth, rate limit, body limit, fallbacks, request IDs,
      provider error mapping, model-list failure isolation.
- [x] Catalog/config: env discovery, local opt-in, JSON config validation.
- [x] Links Notation: reader, writer, round-trip, `.lino` config loading.
- [x] CLI: help, provider list, missing configuration.
- [x] Site descriptors: shipped descriptors, id resolution, prototype-key
      rejection.
- [x] Telegram Web session: chat normalization, ask flow with an injected
      commander, `minNew` waiting, selector overrides, custom `openChat`.
- [x] Browser asker `minNew` answer waiting and descriptor-id sessions;
      `telegram`/`agent` config kinds give construct-in-code errors.
- [x] `npm test`, `npm run lint`, `npm run format:check`,
      `npm run check:duplication`, and `bun test` all green (final gate);
      the full CI pipeline (test matrix, CodeQL, links, changeset) is green
      on the PR branch.

## 7. How to continue

```bash
# Branch and clone state
git clone https://github.com/link-assistant/any-ai-api.git
cd any-ai-api
git checkout feature/issue-7-web-access-completion
npm install            # or: bun install
npm test               # node --test --test-timeout=30000 tests/*.test.js
npm run lint
npm run format:check
npm run check:duplication
```

Invariants to preserve:

- The main library entry (`src/index.js`) must stay browser-safe: no `node:*`
  imports. Only `src/server.js`, `src/config.js` (if it reads files), and the
  CLI may use Node built-ins.
- Every provider must work with an injected fake `fetch`; tests never touch the
  network.
- Web-access providers are never created by environment auto-discovery.
- Existing public exports and tests from PR #8 must keep working.
- Files stay under 1500 lines, ESLint warnings fail changed files, Prettier is
  enforced, and duplicated blocks must stay under the jscpd threshold.
- Exactly one changeset file must be _added_ by this PR (CI counts additions,
  not edits); `.changeset/issue-7-provider-expansion.md` is that file.

Verification beyond unit tests (credential-gated, skipped by default):

```bash
OPENAI_API_KEY=... ANY_AI_API_LIVE=1 npm test
ANTHROPIC_API_KEY=... ANY_AI_API_LIVE=1 npm test
GOOGLE_API_KEY=... ANY_AI_API_LIVE=1 npm test
```

## 8. Risk register

| Risk                                                   | Mitigation                                                                                                       |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Native protocol drift (Anthropic/Gemini fields change) | Keep translations isolated in one file per provider; tests assert exact bodies; docs link to official references |
| Upstream model lists are slow/large                    | TTL cache, 10-page cap, per-provider failure isolation                                                           |
| Retries duplicate tool-call side effects               | Retry only before a response is consumed; never retry a stream after bytes are emitted                           |
| Auth/rate-limit defaults surprise users                | Auth is opt-in, rate limit is opt-in, CORS is opt-in; CLI logs the active policy                                 |
| Secrets leak in errors/logs                            | Provider errors redact configured keys; request logs omit headers and bodies                                     |
| Browser bundling breaks on Node imports                | Server/config/CLI are separate entry points; main entry stays web-safe                                           |
| Scope creep into billing/observability                 | Section 3.8 records the boundary explicitly                                                                      |
