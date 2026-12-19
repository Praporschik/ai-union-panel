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

    const protectedPaths = ["/api/auth/check", "/api/task", "/api/diagnostic/gemini", "/api/agent/gemini", "/api/agent/deepseek"];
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

      if (url.pathname === "/api/diagnostic/gemini") {
        if (!env.GEMINI_API_KEY || env.GEMINI_API_KEY.length < 20) {
          return json({ ok: false, error: "Gemini API key is missing from Production secrets." }, 503, headers);
        }
        const startedAt = Date.now();
        try {
          const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: "Ответь одним словом: OK." }] }],
              generationConfig: { temperature: 0, maxOutputTokens: 8 },
            }),
            signal: AbortSignal.timeout(20000),
          });
          const data = await response.json().catch(() => ({}));
          const answer = data?.candidates?.[0]?.content?.parts?.map((part) => typeof part.text === "string" ? part.text : "").join("").trim();
          if (!response.ok) {
            return json({ ok: false, provider: "Gemini", providerStatus: response.status, providerMessage: data?.error?.message || "Google API rejected the request", elapsedMs: Date.now() - startedAt }, 200, headers);
          }
          if (!answer) {
            return json({ ok: false, provider: "Gemini", providerStatus: response.status, providerMessage: "Google returned no text. Finish reason: " + (data?.candidates?.[0]?.finishReason || "unknown"), elapsedMs: Date.now() - startedAt }, 200, headers);
          }
          return json({ ok: true, provider: "Gemini", model: data?.modelVersion || GEMINI_MODEL, answer, elapsedMs: Date.now() - startedAt }, 200, headers);
        } catch (error) {
          return json({ ok: false, provider: "Gemini", providerMessage: error?.name === "TimeoutError" ? "Gemini did not respond within 20 seconds." : (error?.message || "Network error"), elapsedMs: Date.now() - startedAt }, 200, headers);
        }
      }

      if (url.pathname === "/api/task") {
        if (!env.GEMINI_API_KEY || env.GEMINI_API_KEY.length < 20) {
          return json({ ok: false, error: "Gemini API key is not configured in Worker secrets." }, 503, headers);
        }
        if (!env.DEEPSEEK_API_KEY || env.DEEPSEEK_API_KEY.length < 20) {
          return json({ ok: false, error: "DeepSeek API key is not configured in Worker secrets." }, 503, headers);
        }
        const task = body.task.trim();
        const callGemini = async (prompt, maxOutputTokens = 900) => {
          const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: prompt }] }],
              generationConfig: { temperature: 0.3, maxOutputTokens },
            }),
            signal: AbortSignal.timeout(45000),
          });
          const data = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(`Gemini API error (${response.status}): ${data?.error?.message || "request rejected"}`);
          const answer = data?.candidates?.[0]?.content?.parts?.map((part) => typeof part.text === "string" ? part.text : "").join("\\n").trim();
          if (!answer) throw new Error("Gemini returned an empty answer");
          return answer;
        };
        const callDeepSeek = async (messages, maxTokens = 900) => {
          const response = await fetch("https://api.deepseek.com/chat/completions", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Authorization": `Bearer ${env.DEEPSEEK_API_KEY}` },
            body: JSON.stringify({
              model: "deepseek-flash",
              messages,
              thinking: { type: "disabled" },
              max_tokens: maxTokens,
              stream: false,
            }),
            signal: AbortSignal.timeout(12000),
          });
          const data = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(`DeepSeek API error (${response.status}): ${data?.error?.message || "request rejected"}`);
          const answer = data?.choices?.[0]?.message?.content;
          if (typeof answer !== "string" || !answer.trim()) throw new Error("DeepSeek returned an empty answer");
          return answer.trim();
        };
        const geminiInitialPrompt = [
          "Ты — независимый исследователь AI UNION. Отвечай по-русски.",
          "Дай самостоятельный, полезный ответ. Отделяй факты от предположений, отмечай риски и неопределённость. Не выдумывай источники.",
          "",
          "ЗАДАЧА:",
          task,
        ].join("\\n");
        const deepseekInitialMessages = [
          { role: "system", content: "Ты — независимый технический эксперт AI UNION. Отвечай по-русски. Проверяй логику, практическую реализуемость, риски и неопределённость. Не выдумывай факты." },
          { role: "user", content: task },
        ];

        const initial = await Promise.allSettled([
          callGemini(geminiInitialPrompt, 900),
          callDeepSeek(deepseekInitialMessages, 900),
        ]);
        const geminiAnswer = initial[0].status === "fulfilled" ? initial[0].value : "";
        const deepseekAnswer = initial[1].status === "fulfilled" ? initial[1].value : "";
        if (!geminiAnswer && !deepseekAnswer) {
          return json({ ok: false, error: "Оба эксперта временно не смогли ответить.", details: [initial[0].reason?.message, initial[1].reason?.message].filter(Boolean) }, 502, headers);
        }

        if (!geminiAnswer || !deepseekAnswer) {
          const selected = geminiAnswer || deepseekAnswer;
          const source = geminiAnswer ? "Gemini" : "DeepSeek";
          if (!selected) return json({ ok: false, error: "Оба эксперта временно не смогли ответить.", details: ["Gemini: " + (initial[0].reason?.message || "ответ не получен"), "DeepSeek: " + (initial[1].reason?.message || "ответ не получен")] }, 502, headers);
          return json({ ok: true, coordinator: "single-expert-fallback", answer: selected + "\n\n[AI UNION: пока доступен только " + source + ". Платный координатор OpenAI не вызывался.]", rounds: 0, agents: { gemini: { answer: geminiAnswer, available: Boolean(geminiAnswer), error: initial[0].reason?.message || null }, deepseek: { answer: deepseekAnswer, available: Boolean(deepseekAnswer), error: initial[1].reason?.message || null } } }, 200, headers);
        }

        const critiqueTasks = [];
        if (geminiAnswer && deepseekAnswer) {
          critiqueTasks.push(
            callGemini([
              "Ты участвуешь в ограниченном раунде взаимной проверки AI UNION.",
              "Проверь ответ DeepSeek относительно исходной задачи. Найди конкретные ошибки, слабые места, неподтверждённые утверждения и то, что стоит сохранить.",
              "Не переписывай весь ответ. Дай краткую предметную критику до 350 слов. Если существенных ошибок нет — прямо скажи.",
              "",
              "ИСХОДНАЯ ЗАДАЧА:", task,
              "ТВОЙ ПЕРВЫЙ ОТВЕТ:", geminiAnswer,
              "ОТВЕТ DEEPSEEK:", deepseekAnswer,
            ].join("\\n"), 500),
            callDeepSeek([
              { role: "system", content: "Ты проводишь один ограниченный раунд взаимной проверки AI UNION. Кратко и по существу проверь ответ Gemini: найди конкретные ошибки, слабые места, неподтверждённые утверждения и сильные стороны. Не переписывай весь ответ. До 350 слов. Если существенных ошибок нет — скажи прямо." },
              { role: "user", content: "ИСХОДНАЯ ЗАДАЧА:\\n" + task + "\\n\\nОТВЕТ GEMINI:\\n" + geminiAnswer + "\\n\\nТВОЙ ПЕРВЫЙ ОТВЕТ:\\n" + deepseekAnswer },
            ], 500),
          );
        }
        const critiques = critiqueTasks.length ? await Promise.allSettled(critiqueTasks) : [];
        const geminiCritique = critiques[0]?.status === "fulfilled" ? critiques[0].value : "Проверка Gemini не выполнена.";
        const deepseekCritique = critiques[1]?.status === "fulfilled" ? critiques[1].value : "Проверка DeepSeek не выполнена.";

        const coordinatorInput = [
          "ИСХОДНАЯ ЗАДАЧА:",
          task,
          "",
          "ПЕРВЫЙ ОТВЕТ GEMINI:",
          geminiAnswer || "Не получен.",
          "",
          "ПЕРВЫЙ ОТВЕТ DEEPSEEK:",
          deepseekAnswer || "Не получен.",
          "",
          "КРИТИКА GEMINI НА ОТВЕТ DEEPSEEK:",
          geminiCritique,
          "",
          "КРИТИКА DEEPSEEK НА ОТВЕТ GEMINI:",
          deepseekCritique,
        ].join("\\n");
        let coordinatorResponse;
        try {
          coordinatorResponse = await fetch("https://api.openai.com/v1/responses", {
            method: "POST",
            headers: { "Content-Type": "application/json", "Authorization": `Bearer ${env.OPENAI_API_KEY}` },
            body: JSON.stringify({
              model: "gpt-6-luna",
              instructions: "Ты — координатор AI UNION. На основе задачи, двух независимых ответов и их взаимной критики подготовь один качественный итог на русском языке. Сопоставь доказательства, исправь явные ошибки, не скрывай реальные разногласия. Не выдумывай факты и источники. Структура: Итог; Что подтверждено; Разногласия и неопределённость; Практические следующие шаги. Будь ясным и не многословным.",
              input: coordinatorInput,
              max_output_tokens: 900,
            }),
            signal: AbortSignal.timeout(22000),
          });
        } catch {
          return json({ ok: false, error: "Не удалось получить ответ координатора OpenAI за отведённое время. Проверь баланс API и попробуй ещё раз." }, 502, headers);
        }
        const coordinatorData = await coordinatorResponse.json().catch(() => ({}));
        if (!coordinatorResponse.ok) {
          return json({
            ok: false,
            error: "OpenAI coordinator rejected the request.",
            providerStatus: coordinatorResponse.status,
            providerMessage: typeof coordinatorData?.error?.message === "string" ? coordinatorData.error.message.slice(0, 300) : "No provider details",
          }, 502, headers);
        }
        const finalAnswer = coordinatorData?.output_text || coordinatorData?.output
          ?.flatMap((item) => Array.isArray(item.content) ? item.content : [])
          .filter((item) => item.type === "output_text" && typeof item.text === "string")
          .map((item) => item.text)
          .join("\\n")
          .trim();
        if (!finalAnswer) return json({ ok: false, error: "OpenAI coordinator returned an empty answer." }, 502, headers);

        return json({
          ok: true,
          coordinator: "openai",
          model: coordinatorData.model || "gpt-6-luna",
          answer: finalAnswer,
          rounds: 1,
          agents: {
            gemini: { answer: geminiAnswer, critique: geminiCritique, available: Boolean(geminiAnswer) },
            deepseek: { answer: deepseekAnswer, critique: deepseekCritique, available: Boolean(deepseekAnswer) },
          },
        }, 200, headers);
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
