# AI UNION API — foundation

This is the first, deliberately limited Cloudflare Worker foundation for the AI UNION panel.

## Included now

- `GET /api/health`: reports service status and whether provider secrets are present (never returns secret values).
- `POST /api/task`: validates the incoming task and returns a clear "providers not connected" response until model routing is implemented.
- CORS is restricted to the published GitHub Pages origin: `https://praporschik.github.io`.

## Security

- Do not put provider API keys in `index.html`, browser JavaScript, or any public repository file.
- Store deployed keys as Cloudflare Worker secrets.
- For local development, copy `.dev.vars.example` to `.dev.vars` and fill it locally. Do not commit `.dev.vars`.
- The task endpoint is not yet connected to model providers. Do not treat this foundation as a production-ready public API.

## Next steps

1. Create a Cloudflare account and Worker named `ai-union-api`.
2. Deploy this Worker from the repository using Wrangler or Cloudflare's Git integration.
3. Add provider keys as Worker secrets only after the account and billing limits are configured.
4. Implement provider adapters, bounded discussion rounds, usage limits, and coordinator synthesis.
5. Connect the panel only after the API is deployed and tested.

## Local commands

Install Wrangler, then run:

```sh
npx wrangler dev
npx wrangler deploy
```
