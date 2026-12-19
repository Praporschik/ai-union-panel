const ALLOWED_ORIGINS = new Set(["https://praporschik.github.io"]);
const MAX_TASK_LENGTH = 8000;
const MAX_BODY_BYTES = 12000;
const GEMINI_MODEL = "gemini-3.8-flash";

function corsHeaders(origin) {
  const headers = new Headers({
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  });
  if (origin && ALLOWED_ORIGINS.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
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
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

function hasValidBearerToken(request, expectedToken) {
  if (!expectedToken || expectedToken.length < 32) return false;
  const authorization = request.headers.get("Authorization") || "";
  if (!authorization.startsWith("Bearer ")) return false;
  return safeEqual(authorization.slice(7), expectedToken);
}

async function readJson(request) {
  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > MAX_BODY_BYTES) {
    return { error: json({ ok: false, error: "Request body is too large" }, 413) };
  }
  try {
    return { body: await request.json() };
  } catch {
    return { error: json({ ok: false, error: "Request body must be valid JSON" }, 400) };
  }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const headers = corsHeaders(origin);
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      if (!isAllowedOrigin(request)) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers });
    }
    if (!isAllowedOrigin(request)) return json({ ok: false, error: "Origin not allowed" }, 403, headers);

    if (url.pathname === "/api/health" && request.method === "GET") {
      return json({ ok: true, service: "AI UNION API", stage: "gemini-ready" }, 200, headers);
    }

    const protectedPaths = ["/api/auth/check", "/api/task", "/api/agent/gemini", "/api/agent/deepseek"];
    if (protectedPaths.includes(url.pathname) && request.method === "POST") {
      if (!env.AI_UNION_ACCESS_TOKEN || env.AI_UNION_ACCESS_TOKEN.length < 32) {
        return json({ ok: false, error: "API access token is not configured" }, 503, headers);
      }
      if (!hasValidBearerToken(request, env.AI_UNION_ACCESS_TOKEN)) {
        return json({ ok: false, error: "Unauthorized" }, 401, headers);
      }
      if (!env.API_RATE_LIMITER) {
        return json({ ok: false, error: "Rate limiter is not configured" }, 503, headers);
      }

      const { success } = await env.API_RATE_LIMITER.limit({ key: "ai-union-owner" });
      if (!success) {
        return json({ ok: false, error: "Rate limit exceeded. Please wait before trying again." }, 429, headers);
      }

      if (url.pathname === "/api/auth/check") {
        return json({ ok: true, authenticated: true, message: "Owner access verified" }, 200, headers);
      }

      const parsed = await readJson(request);
      if (parsed.error) return json(await parsed.error.json(), parsed.error.status, headers);
      const body = parsed.body;
      if (!body || typeof body.task !== "string" || !body.task.trim()) {
        return json({ ok: false, error: "A non-empty task field is required" }, 400, headers);
      }
      if (body.task.length > MAX_TASK_LENGTH) {
        return json({ ok: false, error: "Task is too long" }, 413, headers);
      }

      if (url.pathname === "/api/task") {
        return json({ ok: false, error: "Use the dedicated agent endpoint for now.", stage: "gemini-ready" }, 501, headers);
      }

      if (url.pathname === "/api/agent/deepseek") {
        if (!env.DEEPSEEK_API_KEY || env.DEEPSEEK_API_KEY.length < 20) {
          return json({ ok: false, error: "DeepSeek API key is not configured in Worker secrets." }, 503, headers);
        }

        let upstream;
        try {
          upstream = await fetch("https://api.deepseek.com/chat/completions", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Authorization": `Bearer ${env.DEEPSEEK_API_KEY}`,
            },
            body: JSON.stringify({
              model: "deepseek-flash",
              messages: [
                {
                  role: "system",
                  content: "Ты — технический эксперт команды AI UNION. Отвечай по-русски. Проверяй логику и техническую реализуемость. Отделяй факты от предположений, указывай риски и неопределённость. Отвечай ясно и по существу.",
                },
                { role: "user", content: body.task.trim() },
              ],
              thinking: { type: "disabled" },
              max_tokens: 1200,
              stream: false,
            }),
          });
        } catch {
          return json({ ok: false, error: "Could not reach DeepSeek. Try again later." }, 502, headers);
        }

        const result = await upstream.json().catch(() => ({}));
        if (!upstream.ok) {
          return json({
            ok: false,
            error: "DeepSeek rejected the request.",
            providerStatus: upstream.status,
            providerMessage: typeof result?.error?.message === "string" ? result.error.message.slice(0, 300) : "No provider details",
          }, 502, headers);
        }

        const answer = result?.choices?.[0]?.message?.content;
        if (typeof answer !== "string" || !answer.trim()) {
          return json({ ok: false, error: "DeepSeek returned an empty answer." }, 502, headers);
        }

        return json({
          ok: true,
          agent: "deepseek",
          model: result.model || "deepseek-flash",
          answer: answer.trim(),
        }, 200, headers);
      }

      if (!env.GEMINI_API_KEY || env.GEMINI_API_KEY.length < 20) {
        return json({ ok: false, error: "Gemini API key is not configured in Worker secrets." }, 503, headers);
      }

      const prompt = [
        "Ты — исследователь команды AI UNION.",
        "Отвечай по-русски, если пользователь не попросил другой язык.",
        "Отделяй проверяемые факты от предположений. Не выдумывай источники, цифры и ссылки.",
        "Если данных недостаточно, прямо укажи неопределённость и что нужно проверить.",
        "",
        "ЗАДАНИЕ:",
        body.task.trim(),
      ].join("\n");

      let upstream;
      try {
        upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": env.GEMINI_API_KEY,
          },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.3, maxOutputTokens: 1800 },
          }),
        });
      } catch {
        return json({ ok: false, error: "Could not reach Gemini. Try again later." }, 502, headers);
      }

      const result = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        return json({
          ok: false,
          error: "Gemini rejected the request.",
          providerStatus: upstream.status,
          providerMessage: typeof result?.error?.message === "string" ? result.error.message.slice(0, 300) : "No provider details",
        }, 502, headers);
      }

      const answer = result?.candidates?.[0]?.content?.parts
        ?.map((part) => typeof part.text === "string" ? part.text : "")
        .join("\n")
        .trim();

      if (!answer) {
        return json({ ok: false, error: "Gemini returned an empty answer. Check whether the request was blocked." }, 502, headers);
      }

      return json({
        ok: true,
        agent: "gemini",
        model: result.modelVersion || GEMINI_MODEL,
        answer,
      }, 200, headers);
    }

    return json({ ok: false, error: "Not found" }, 404, headers);
  },
};
