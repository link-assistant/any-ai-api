---
'@link-foundation/example-package-name': minor
---

Add the first increment of the any-ai-api product: an OpenAI-compatible HTTP API (`GET /v1/models`, `POST /v1/chat/completions`, `POST /v1/responses`) exposed via the `./server` entry point, with a pluggable provider registry, a deterministic offline echo provider, an OpenAI-compatible upstream provider for official API endpoints and routers, and a web-access provider that drives a chat website through a real browser via browser-commander (headed by default so a human can solve logins and CAPTCHAs; launched with the basic-password-store restriction so no KWallet unlock dialog can stall automation). Web-access sites can submit by clicking a selector or pressing Enter, and the README documents live-verified descriptors for the named sites (Yandex Alice works without login; DeepSeek and Google AI Mode need a one-time human login).
