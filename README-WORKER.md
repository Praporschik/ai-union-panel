# AI UNION API — protected foundation

Cloudflare Worker API for the AI UNION panel.

## Endpoints

- `GET /api/health`: public, minimal health response.
- `POST /api/auth/check`: verifies the owner bearer token.
- `POST /api/agent/gemini`: sends a task to Gemini and returns its answer. Requires the owner bearer token and the `GEMINI_API_KEY` Worker secret.
- `POST /api/agent/deepseek`: sends a task to DeepSeek Flash and returns its answer. Requires the owner bearer token and the `DEEPSEEK_API_KEY` Worker secret.
- `POST /api/task`: runs Gemini and DeepSeek independently, performs one bounded mutual-critique round, then asks the OpenAI coordinator for the final synthesis.

## Protection included

- CORS allows the published panel origin: `https://praporschik.github.io`.
- Owner token is stored as a Cloudflare Worker secret named `AI_UNION_ACCESS_TOKEN`.
- Tokens shorter than 32 characters are rejected.
- Cloudflare rate-limit binding allows 20 requests per 60 seconds per Cloudflare location. This is an abuse-control layer, not a strict global spending cap.
- Task text is limited to 8,000 characters and request bodies to 12 KB.
- Provider API keys are stored only as Cloudflare Worker secrets; they are never sent to the browser.
- Gemini uses Google's `generateContent` REST endpoint.
- DeepSeek uses `POST https://api.deepseek.com/chat/completions`, model `deepseek-flash`, with thinking disabled for the normal technical-expert response.

## Configure Cloudflare secrets

In the Cloudflare dashboard, open the `ai-union-api` Worker and add these under **Settings → Variables and Secrets → Runtime variables and secrets → Production** as **Secrets**:

- `AI_UNION_ACCESS_TOKEN`: unique random owner key, at least 32 characters.
- `GEMINI_API_KEY`: API key created in Google AI Studio.
- `DEEPSEEK_API_KEY`: API key created in the DeepSeek Platform.\n- `OPENAI_API_KEY`: OpenAI project API key used only by the server-side coordinator (model `gpt-6-luna`).

Do not put any key in GitHub, source code, build variables, screenshots, or public messages.

For local development, copy `.dev.vars.example` to `.dev.vars` and fill values locally. Never commit `.dev.vars`.

## Important limitations

The first bounded multi-agent workflow is implemented: Gemini and DeepSeek answer independently, exchange one critique each, and OpenAI produces the final synthesis. This currently uses up to five provider calls per task when both experts succeed. The Cloudflare rate limiter is not a strict global spending cap; provider billing remains separate. Claude, persistent chat history, and strict global spending controls are not implemented yet.

## Deploy

The Worker is connected to the GitHub repository through Cloudflare. Changes to the production branch trigger deployment. For local development:

```sh
npx wrangler dev
npx wrangler deploy
```
