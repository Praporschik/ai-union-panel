# AI UNION API — protected foundation

Cloudflare Worker API for the AI UNION panel.

## Endpoints

- `GET /api/health`: public, minimal health response.
- `POST /api/auth/check`: verifies the owner bearer token.
- `POST /api/agent/gemini`: sends a task to Gemini and returns its answer. Requires the owner bearer token and the `GEMINI_API_KEY` Worker secret.
- `POST /api/task`: reserved for the future multi-agent coordinator; not implemented yet.

## Protection included

- CORS allows the published panel origin: `https://praporschik.github.io`.
- Owner token is stored as a Cloudflare Worker secret named `AI_UNION_ACCESS_TOKEN`.
- Tokens shorter than 32 characters are rejected.
- Cloudflare rate-limit binding allows 20 requests per 60 seconds per Cloudflare location. This is an abuse-control layer, not a strict global spending cap.
- Task text is limited to 8,000 characters and request bodies to 12 KB.
- Gemini API key is stored only as a Cloudflare Worker secret named `GEMINI_API_KEY`; it is never sent to the browser.
- Gemini requests use `gemini-3.8-flash` through Google's `generateContent` REST endpoint.

## Configure Cloudflare secrets

In the Cloudflare dashboard, open the `ai-union-api` Worker and add these under **Settings → Variables and Secrets → Runtime variables and secrets → Production** as **Secrets**:

- `AI_UNION_ACCESS_TOKEN`: unique random owner key, at least 32 characters.
- `GEMINI_API_KEY`: API key created in Google AI Studio.

Do not put either key in GitHub, source code, build variables, screenshots, or public messages.

For local development, copy `.dev.vars.example` to `.dev.vars` and fill values locally. Never commit `.dev.vars`.

## Important limitations

Only Gemini is connected in this stage. DeepSeek, OpenAI, Claude, automatic multi-agent rounds, and global spending controls are not implemented yet. Before connecting more paid model APIs, add provider-specific spend controls, strict usage accounting, and monitoring.

## Deploy

The Worker is connected to the GitHub repository through Cloudflare. Merging changes to the production branch triggers deployment. For local development:

```sh
npx wrangler dev
npx wrangler deploy
```
