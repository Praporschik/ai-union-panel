const ALLOWED_ORIGINS = new Set([
  "https://praporschik.github.io",
]);

function corsHeaders(origin) {
  const headers = new Headers({
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  });

  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }

  return headers;
}

function json(data, status = 200, extraHeaders = {}) {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");

  return new Response(JSON.stringify(data), { status, headers });
}

function isAllowedOrigin(request) {
  const origin = request.headers.get("Origin");
  return !origin || ALLOWED_ORIGINS.has(origin);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const headers = corsHeaders(origin);
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      if (!isAllowedOrigin(request)) {
        return new Response(null, { status: 403 });
      }
      return new Response(null, { status: 204, headers });
    }

    if (!isAllowedOrigin(request)) {
      return json({ ok: false, error: "Origin not allowed" }, 403, headers);
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      return json({
        ok: true,
        service: "AI UNION API",
        stage: "foundation",
        providersConfigured: {
          openai: Boolean(env.OPENAI_API_KEY),
          gemini: Boolean(env.GEMINI_API_KEY),
          deepseek: Boolean(env.DEEPSEEK_API_KEY),
          claude: Boolean(env.ANTHROPIC_API_KEY),
        },
      }, 200, headers);
    }

    if (url.pathname === "/api/task" && request.method === "POST") {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ ok: false, error: "Request body must be valid JSON" }, 400, headers);
      }

      if (!body || typeof body.task !== "string" || !body.task.trim()) {
        return json({ ok: false, error: "A non-empty task field is required" }, 400, headers);
      }

      return json({
        ok: false,
        error: "AI providers are not connected yet",
        stage: "foundation",
      }, 503, headers);
    }

    return json({ ok: false, error: "Not found" }, 404, headers);
  },
};
