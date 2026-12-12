import { describe, expect } from 'test-anywhere';
import { createServer } from 'node:http';

import {
  createProviderRegistry,
  createWebAccessProvider,
  launchWebAccessSession,
} from '../src/index.js';
import { startServer } from '../src/server.js';
import { itUnless } from './helpers/skip.js';

/**
 * Real-browser end-to-end test for the web-access path. It replays a chat
 * site with a locally served page and never touches a provider website,
 * so it is safe to run anywhere a browser can start — and it stays skipped
 * in CI, which never reaches Google or any AI site directly.
 *
 * Run locally with: WEB_ACCESS_E2E=1 npm test (headed by default; add
 * WEB_ACCESS_E2E_HEADLESS=1 for a headless run). Requires browser-commander
 * and an engine (playwright or puppeteer) installed, plus a Chrome-family
 * browser on the machine.
 */

const REPLAY_PAGE = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Replay chat</title>
  </head>
  <body>
    <textarea id="composer" class="composer"></textarea>
    <button id="send" class="send">Send</button>
    <div id="log"></div>
    <script>
      const composer = document.getElementById('composer');
      const send = document.getElementById('send');
      const log = document.getElementById('log');
      send.addEventListener('click', () => {
        const text = composer.value.trim();
        if (!text) return;
        const entry = document.createElement('div');
        entry.className = 'assistant-message';
        entry.textContent = 'echo: ' + text;
        log.appendChild(entry);
        composer.value = '';
      });
    </script>
  </body>
</html>`;

async function browserCommanderInstalled() {
  try {
    await import('browser-commander');
    return true;
  } catch {
    return false;
  }
}

const enabled = process.env.WEB_ACCESS_E2E === '1';
const installed = await browserCommanderInstalled();

const itE2E = itUnless(
  enabled ? null : 'set WEB_ACCESS_E2E=1 to run the real-browser e2e test',
  installed ? null : 'browser-commander is not installed'
);

describe('web access e2e (real browser, local replay page)', () => {
  itE2E(
    'answers chat completions and responses through a real browser',
    async () => {
      const pageServer = createServer((request, response) => {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        response.end(REPLAY_PAGE);
      });
      await new Promise((resolve) => {
        pageServer.listen(0, '127.0.0.1', resolve);
      });
      const pageUrl = `http://127.0.0.1:${pageServer.address().port}/`;

      const session = await launchWebAccessSession({
        site: {
          url: pageUrl,
          composer: '#composer',
          submit: '#send',
          answer: '.assistant-message',
          answerTimeout: 15000,
        },
        headless: process.env.WEB_ACCESS_E2E_HEADLESS === '1',
      });

      const provider = createWebAccessProvider({
        name: 'replay-web',
        ask: session.ask,
      });
      const registry = createProviderRegistry([provider]);
      const started = await startServer({
        registry,
        port: 0,
        host: '127.0.0.1',
      });

      try {
        const chatResponse = await fetch(
          `${started.baseUrl}/v1/chat/completions`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              model: 'replay-web',
              messages: [{ role: 'user', content: 'hello from the api' }],
            }),
          }
        );
        expect(chatResponse.status).toBe(200);
        const chatPayload = await chatResponse.json();
        expect(chatPayload.choices[0].message.content).toBe(
          'echo: hello from the api'
        );

        const responsesResponse = await fetch(
          `${started.baseUrl}/v1/responses`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              model: 'replay-web',
              input: 'responses api path',
            }),
          }
        );
        expect(responsesResponse.status).toBe(200);
        const responsesPayload = await responsesResponse.json();
        expect(responsesPayload.output[0].content[0].text).toBe(
          'echo: responses api path'
        );
      } finally {
        await started.close();
        await session.close();
        await new Promise((resolve) => {
          pageServer.close(resolve);
        });
      }
    }
  );
});
