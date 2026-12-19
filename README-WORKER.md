# AI UNION API — protected foundation

Cloudflare Worker API for the AI UNION panel.

## Endpoints

- `GET /api/health`: public, minimal health response. It does not disclose configured provider secrets.
- `POST /api/task`: requires `Authorization: Bearer <AI_UNION_ACCESS_TOKEN>`. Provider calls are not implemented yet; valid requests currently receive a deliberate 503 response.

## Protection included

- CORS allows the published panel origin: `https://praporschik.github.io`.
- `POST /api/task` requires a bearer token stored as a Cloudflare Worker secret named `AI_UNION_ACCESS_TOKEN`.
- Tokens shorter than 32 characters are rejected.
- Cloudflare rate-limit binding allows 20 authenticated task requests per 60 seconds per Cloudflare location. Cloudflare documents this limiter as approximate and location-local, not a strict global spending cap.
- Task text is limited to 8,000 characters and request bodies to 12 KB.
- Health responses do not reveal whether provider API keys are configured.

## Configure Cloudflare secrets

In the Cloudflare dashboard, open the `ai-union-api` Worker and add `AI_UNION_ACCESS_TOKEN` under Settings → Variables and Secrets as a **Secret**. Generate a unique random value of at least 32 characters. Do not put it in GitHub, source code, screenshots, or public messages.

Provider keys (`OPENAI_API_KEY`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY`, `ANTHROPIC_API_KEY`) should be added as Worker secrets only when their provider adapters are ready and usage limits are configured.

For local development, copy `.dev.vars.example` to `.dev.vars` and fill values locally. Never commit `.dev.vars`.

## Important limitations

The rate limiter is an abuse-control layer, not a guaranteed global budget ceiling. Before connecting paid model APIs, add provider-specific spend controls, strict usage accounting, and an owner-authenticated client flow. The current task endpoint deliberately does not call any model.

## Deploy

The Worker is connected to the GitHub repository through Cloudflare. Merging changes to the production branch triggers deployment. For local development:

```sh
npx wrangler dev
npx wrangler deploy
```
