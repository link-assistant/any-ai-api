---
'@link-foundation/example-package-name': minor
---

Land the two deferred roadmap items. A dependency-free Telegram bot front end (`createTelegramBot`, `createTelegramClient`, `createTelegramWebhookHandler`, `createGatewayBotComplete`) answers bot messages through any registered provider using the plain-fetch Telegram Bot API, with long polling, webhook secret-token verification, 4096-character reply chunking, typing actions, and retry backoff; the CLI gains a `telegram` command (`any-ai-api telegram --model ...`) driven by `TELEGRAM_BOT_TOKEN`. CLI coding agents become OpenAI-compatible models through agent-commander (`createAgentCommanderAsker`, `launchAgentCommanderSession`): agent-commander stays an optional dependency imported lazily, so the Node 20 core is unaffected by its Node 22 requirement, and each prompt runs one detached agent collected with `stop`.
