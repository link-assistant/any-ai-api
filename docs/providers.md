# Provider reference

Every catalog provider is enabled by setting its environment variable (see
[`.env.example`](../.env.example)); the gateway discovers them at startup.
Local providers need `ANY_AI_API_INCLUDE_LOCAL=1` instead of a key.

> **Prefer direct API access.** If you can get an official API key or a free
> tier, use it: it is faster, more reliable, and unambiguously within the
> provider's terms. Web-access providers (driving a chat website with a real
> browser) are a fallback for users without credentials, and automating a
> website can violate its terms of service — you are responsible for checking
> them. The gateway never bypasses CAPTCHAs or logins; a human solves those in
> the headed browser window once.

## Protocol kinds

| Kind        | Adapter                          | Wire protocol                                        |
| ----------- | -------------------------------- | ---------------------------------------------------- |
| `openai`    | `createOpenAiCompatibleProvider` | OpenAI `/chat/completions`, `/embeddings`, `/models` |
| `anthropic` | `createAnthropicProvider`        | Anthropic Messages API with OpenAI translation       |
| `google`    | `createGoogleProvider`           | Gemini `generateContent` / `streamGenerateContent`   |
| `azure`     | `createAzureOpenAiProvider`      | Azure OpenAI deployment routes                       |

## Catalog

Free tier = the provider offers a free tier or free credits for new accounts.

| Provider       | Kind      | Env variable(s)                                                                 | Base URL                                                          | Free tier | Docs                                                                            |
| -------------- | --------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------- |
| openai         | openai    | `OPENAI_API_KEY`                                                                | `https://api.openai.com/v1`                                       |           | [API reference](https://platform.openai.com/docs/api-reference)                 |
| anthropic      | anthropic | `ANTHROPIC_API_KEY`                                                             | `https://api.anthropic.com/v1`                                    |           | [Messages API](https://docs.anthropic.com/en/api/messages)                      |
| google         | google    | `GOOGLE_API_KEY` / `GEMINI_API_KEY` / `GOOGLE_GENERATIVE_AI_API_KEY`            | `https://generativelanguage.googleapis.com/v1beta`                | yes       | [Gemini API](https://ai.google.dev/gemini-api/docs)                             |
| azure          | azure     | `AZURE_OPENAI_API_KEY` + `AZURE_OPENAI_ENDPOINT` + `AZURE_OPENAI_RESOURCE_NAME` | `https://{resource}.openai.azure.com`                             |           | [Azure OpenAI](https://learn.microsoft.com/azure/ai-services/openai/reference)  |
| deepseek       | openai    | `DEEPSEEK_API_KEY`                                                              | `https://api.deepseek.com/v1`                                     | yes       | [API docs](https://api-docs.deepseek.com)                                       |
| openrouter     | openai    | `OPENROUTER_API_KEY`                                                            | `https://openrouter.ai/api/v1`                                    | yes       | [OpenRouter docs](https://openrouter.ai/docs)                                   |
| groq           | openai    | `GROQ_API_KEY`                                                                  | `https://api.groq.com/openai/v1`                                  | yes       | [Groq docs](https://console.groq.com/docs)                                      |
| mistral        | openai    | `MISTRAL_API_KEY`                                                               | `https://api.mistral.ai/v1`                                       | yes       | [Mistral docs](https://docs.mistral.ai)                                         |
| xai            | openai    | `XAI_API_KEY` / `GROK_API_KEY`                                                  | `https://api.x.ai/v1`                                             |           | [xAI docs](https://docs.x.ai)                                                   |
| together       | openai    | `TOGETHER_API_KEY`                                                              | `https://api.together.xyz/v1`                                     | yes       | [Together docs](https://docs.together.ai)                                       |
| fireworks      | openai    | `FIREWORKS_API_KEY`                                                             | `https://api.fireworks.ai/inference/v1`                           | yes       | [Fireworks docs](https://docs.fireworks.ai)                                     |
| perplexity     | openai    | `PERPLEXITY_API_KEY`                                                            | `https://api.perplexity.ai`                                       |           | [Perplexity docs](https://docs.perplexity.ai)                                   |
| cerebras       | openai    | `CEREBRAS_API_KEY`                                                              | `https://api.cerebras.ai/v1`                                      | yes       | [Cerebras docs](https://inference-docs.cerebras.ai)                             |
| sambanova      | openai    | `SAMBANOVA_API_KEY`                                                             | `https://api.sambanova.ai/v1`                                     | yes       | [SambaNova docs](https://docs.sambanova.ai)                                     |
| nebius         | openai    | `NEBIUS_API_KEY`                                                                | `https://api.studio.nebius.com/v1`                                | yes       | [Nebius docs](https://docs.nebius.com)                                          |
| hyperbolic     | openai    | `HYPERBOLIC_API_KEY`                                                            | `https://api.hyperbolic.xyz/v1`                                   | yes       | [Hyperbolic docs](https://docs.hyperbolic.xyz)                                  |
| novita         | openai    | `NOVITA_API_KEY`                                                                | `https://api.novita.ai/v3/openai`                                 | yes       | [Novita docs](https://novita.ai/docs)                                           |
| chutes         | openai    | `CHUTES_API_KEY`                                                                | `https://llm.chutes.ai/v1`                                        | yes       | [Chutes docs](https://docs.chutes.ai)                                           |
| github-models  | openai    | `GITHUB_TOKEN` / `GH_TOKEN`                                                     | `https://models.github.ai/inference`                              | yes       | [GitHub Models](https://docs.github.com/en/github-models)                       |
| huggingface    | openai    | `HF_TOKEN` / `HUGGINGFACE_API_KEY`                                              | `https://router.huggingface.co/v1`                                | yes       | [HF inference providers](https://huggingface.co/docs/inference-providers)       |
| cohere         | openai    | `COHERE_API_KEY`                                                                | `https://api.cohere.com/compatibility/v1`                         | yes       | [Cohere compatibility API](https://docs.cohere.com/docs/compatibility-api)      |
| moonshot       | openai    | `MOONSHOT_API_KEY`                                                              | `https://api.moonshot.ai/v1`                                      | yes       | [Moonshot docs](https://platform.moonshot.ai/docs)                              |
| zhipu          | openai    | `ZHIPU_API_KEY`                                                                 | `https://open.bigmodel.cn/api/paas/v4`                            | yes       | [Zhipu docs](https://docs.bigmodel.cn)                                          |
| minimax        | openai    | `MINIMAX_API_KEY`                                                               | `https://api.minimax.io/v1`                                       | yes       | [MiniMax docs](https://platform.minimax.io/docs)                                |
| dashscope      | openai    | `DASHSCOPE_API_KEY`                                                             | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1`          | yes       | [Model Studio](https://help.aliyun.com/zh/model-studio)                         |
| siliconflow    | openai    | `SILICONFLOW_API_KEY`                                                           | `https://api.siliconflow.cn/v1`                                   | yes       | [SiliconFlow docs](https://docs.siliconflow.cn)                                 |
| volcengine     | openai    | `ARK_API_KEY` / `VOLCENGINE_API_KEY`                                            | `https://ark.cn-beijing.volces.com/api/v3`                        | yes       | [Volcengine docs](https://www.volcengine.com/docs/82379)                        |
| baidu          | openai    | `QIANFAN_API_KEY` / `BAIDU_API_KEY`                                             | `https://qianfan.baidubce.com/v2`                                 | yes       | [ERNIE bot API](https://cloud.baidu.com/doc/qianfan/index.html)                 |
| nvidia         | openai    | `NVIDIA_API_KEY`                                                                | `https://integrate.api.nvidia.com/v1`                             | yes       | [NVIDIA NIM](https://docs.nvidia.com/nim)                                       |
| upstage        | openai    | `UPSTAGE_API_KEY`                                                               | `https://api.upstage.ai/v1/solar`                                 | yes       | [Upstage docs](https://developers.upstage.ai)                                   |
| ai21           | openai    | `AI21_API_KEY`                                                                  | `https://api.ai21.com/studio/v1`                                  | yes       | [AI21 docs](https://docs.ai21.com)                                              |
| scaleway       | openai    | `SCALEWAY_API_KEY`                                                              | `https://api.scaleway.ai/v1`                                      | yes       | [Scaleway generative APIs](https://www.scaleway.com/en/docs/generative-apis)    |
| cloudflare     | openai    | `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`                                | `https://api.cloudflare.com/client/v4/accounts/{accountId}/ai/v1` | yes       | [Workers AI](https://developers.cloudflare.com/workers-ai)                      |
| link-assistant | openai    | `LINK_ASSISTANT_TOKEN` + `LINK_ASSISTANT_BASE_URL`                              | `https://{router}/api/services/openai/v1`                         | yes       | [link-assistant](https://github.com/link-assistant)                             |
| ollama         | openai    | (local, no key)                                                                 | `http://127.0.0.1:11434/v1`                                       | local     | [Ollama OpenAI compatibility](https://docs.ollama.com/api/openai-compatibility) |
| lmstudio       | openai    | (local, no key)                                                                 | `http://127.0.0.1:1234/v1`                                        | local     | [LM Studio API](https://lmstudio.ai/docs/api/openai-api)                        |
| llamacpp       | openai    | (local, no key)                                                                 | `http://127.0.0.1:8080/v1`                                        | local     | [llama.cpp server](https://github.com/ggml-org/llama.cpp)                       |
| vllm           | openai    | (local, no key)                                                                 | `http://127.0.0.1:8000/v1`                                        | local     | [vLLM OpenAI server](https://docs.vllm.ai)                                      |

## Native protocol notes

### Anthropic

- Auth uses the `x-api-key` header plus `anthropic-version`, not a bearer token.
- The system prompt is a top-level `system` field, not a `system` message;
  the adapter extracts it from the messages.
- Tool results arrive as `tool_result` content blocks; assistant tool use as
  `tool_use` blocks. The adapter translates both directions.
- `max_tokens` is required; the adapter defaults it (4096) when unset.
- Streaming uses SSE events (`message_start`, `content_block_delta`, …)
  translated into OpenAI chunks.

### Google Gemini

- Auth uses the `x-goog-api-key` header.
- Requests use `contents` / `systemInstruction` / `generationConfig`; the
  adapter translates the OpenAI shape.
- Tool calls are `functionCall` / `functionResponse` parts.
- Usage arrives as `usageMetadata` with `promptTokenCount` /
  `candidatesTokenCount`.
- Embeddings go through `:embedContent` / `:batchEmbedContents`.

### Azure OpenAI

- Auth uses the `api-key` header, and every route carries `api-version`.
- Routes are deployment-based: `/{deployment}/chat/completions`. The
  `deployments` option maps model names to deployments; without it, models map
  to themselves.
- Set `AZURE_OPENAI_ENDPOINT` (full URL) or `AZURE_OPENAI_RESOURCE_NAME`
  (builds `https://{resource}.openai.azure.com`).

## Custom OpenAI-compatible endpoints

Any endpoint speaking the OpenAI protocol works through
`createOpenAiCompatibleProvider` or a config entry with
`kind: 'openai-compatible'`: `baseUrl`, optional `apiKey` (bearer by default;
`auth: 'api-key'` sends a bare key in a custom `apiKeyHeader`), optional
`headers`, `query`, `extraBody`, static `models`, and path overrides for
chat/models/embeddings.

## Web access (opt-in)

The `web-access` provider answers through an injected `ask` function, paired
with `launchWebAccessSession` to drive a real browser via
[browser-commander](https://www.npmjs.com/package/browser-commander). It is
never created by environment discovery. See the README for site descriptors
(`SITE_DESCRIPTORS`, including the shipped `alice` descriptor) and the
terms-of-service warning.

### Telegram

Telegram is served in both directions:

- **Bot front end** (`createTelegramBot`, `src/telegram.js`): a
  dependency-free Telegram Bot API client (long polling or webhook) that
  turns a Telegram chat into a front end for the registered providers.
- **Web session for popular bots** (`launchTelegramSession`,
  `src/providers/telegram-session.js`): Telegram bots cannot message other
  bots, so reaching a popular AI bot programmatically requires a user
  account. The session drives Telegram Web in a logged-in browser session.
  Options: `chat` (peer id, username, or t.me link), `selectors` (overrides
  for `TELEGRAM_SELECTORS`: `composer`, `chatEntry`, `answer`, `webUrl`),
  `readyTimeout` (the QR-login window), `answerTimeout`, `minNew` (default 2:
  the prompt plus one reply), and `openChat` (custom chat-opening step). The
  default selectors are best-effort and overridable; Telegram Web markup
  changes frequently.

### Agent CLIs

`launchAgentCommanderSession` serves CLI coding agents (Claude Code, Codex,
OpenCode, Qwen Code, Gemini CLI, `agent`) through the same API via
[agent-commander](https://github.com/link-assistant/agent-commander), an
optional dependency imported lazily (it requires Node 22+; the core stays on
Node 20). Options: `tool`, `workingDirectory`, `model`, `readOnly`,
`isolation`, `timeoutMs`, `closeTimeoutMs`. Compose the session's `ask` with
`createWebAccessProvider` to serve it as a model. Agent CLIs authenticate
with your own accounts and quotas — keep volumes low and prefer official API
access whenever a key or free tier is available.
