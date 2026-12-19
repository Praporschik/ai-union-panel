const ALLOWED_ORIGINS = new Set([
  "https://praporschik.github.io",
]);

const MAX_TASK_LENGTH = 8000;
const MAX_BODY_BYTES = 12_000;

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
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(JSON.stringify(data), { status, headers });
}

function isAllowedOrigin(request) {
  const origin = request.headers.get("Origin");
  return !origin || ALLOWED_ORIGINS.has(origin);
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }

  let difference = 0;
  for (let i = 0; i < a.length; i += 1) {
    difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return difference === 0;
}

function hasValidBearerToken(request, expectedToken) {
  if (!expectedToken || expectedToken.length < 32) return false;

  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return false;

  return safeEqual(authorization.slice(7), expectedToken);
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
        stage: "protected-foundation",
      }, 200, headers);
    }

    if (url.pathname === "/api/task" && request.method === "POST") {
      if (!env.AI_UNION_ACCESS_TOKEN || env.AI_UNION_ACCESS_TOKEN.length < 32) {
        return json({
          ok: false,
          error: "API access token is not configured",
        }, 503, headers);
      }

      if (!hasValidBearerToken(request, env.AI_UNION_ACCESS_TOKEN)) {
        return json({ ok: false, error: "Unauthorized" }, 401, headers);
      }

      if (!env.API_RATE_LIMITER) {
        return json({
          ok: false,
          error: "Rate limiter is not configured",
        }, 503, headers);
      }

      const { success } = await env.API_RATE_LIMITER.limit({
        key: "ai-union-owner",
      });

      if (!success) {
        return json({
          ok: false,
          error: "Rate limit exceeded. Please wait before trying again.",
        }, 429, headers);
      }

      const contentLength = Number(request.headers.get("Content-Length") || 0);
      if (contentLength > MAX_BODY_BYTES) {
        return json({ ok: false, error: "Request body is too large" }, 413, headers);
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return json({ ok: false, error: "Request body must be valid JSON" }, 400, headers);
      }

      if (!body || typeof body.task !== "string" || !body.task.trim()) {
        return json({ ok: false, error: "A non-empty task field is required" }, 400, headers);
      }

      if (body.task.length > MAX_TASK_LENGTH) {
        return json({ ok: false, error: "Task is too long" }, 413, headers);
      }

      return json({
        ok: false,
        error: "AI providers are not connected yet",
        stage: "protected-foundation",
      }, 503, headers);
    }

    return json({ ok: false, error: "Not found" }, 404, headers);
  },
};
