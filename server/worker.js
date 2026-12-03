// LikeEF API — прослойка между сайтом и бесплатными ИИ-провайдерами.
// Ключи живут здесь, в переменных окружения, а не в браузере.
//
// Цепочка: Cloudflare Workers AI (без ключа) → Groq → OpenRouter.
// Если провайдер ответил ошибкой или лимитом, запрос уходит следующему.

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8" };

function json(data, status, extra) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: Object.assign({}, JSON_HEADERS, extra || {})
  });
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  let allow = "";
  if (!allowed.length) allow = origin || "*";
  else if (allowed.includes("*")) allow = "*";
  else if (allowed.includes(origin)) allow = origin;

  return {
    "Access-Control-Allow-Origin": allow || allowed[0] || "",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Expose-Headers": "X-RateLimit-Left, X-Source-Title, X-Source-Url",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}

async function rateLimit(env, ip) {
  if (!env.RATE_LIMIT) return { ok: true, left: null };
  const limit = parseInt(env.RATE_LIMIT_PER_HOUR || "20", 10);
  const bucket = new Date().toISOString().slice(0, 13);
  const key = "rl:" + ip + ":" + bucket;

  try {
    const current = parseInt((await env.RATE_LIMIT.get(key)) || "0", 10);
    if (current >= limit) return { ok: false, left: 0, limit };
    await env.RATE_LIMIT.put(key, String(current + 1), { expirationTtl: 3700 });
    return { ok: true, left: Math.max(0, limit - current - 1), limit };
  } catch (e) {
    return { ok: true, left: null };
  }
}

const SYSTEM_PROMPT =
  "Ты — LikeEF, помощник по работе с текстом. Отвечай по-русски, кратко и по делу. " +
  "Если данных не хватает или ты не уверен — скажи об этом прямо, не выдумывай факты.";

function buildMessages(body) {
  const messages = [];
  messages.push({ role: "system", content: SYSTEM_PROMPT });

  const history = Array.isArray(body.history) ? body.history.slice(-8) : [];
  history.forEach((m) => {
    if (!m || !m.role || !m.content) return;
    if (m.role !== "user" && m.role !== "assistant") return;
    messages.push({ role: m.role, content: String(m.content).slice(0, 4000) });
  });

  const context = (body.context || "").toString().slice(0, 8000);
  const prompt = (body.prompt || "").toString().slice(0, 4000);

  const content = (context ? "Текст:\n" + context + "\n\n" : "") + (prompt || "Перескажи текст и выдели главное.");
  messages.push({ role: "user", content: content });
  return messages;
}

/* ---------- провайдеры ---------- */

async function askWorkersAI(env, messages) {
  if (!env.AI) throw new Error("Workers AI не подключён");
  const model = env.AI_MODEL || "@cf/meta/llama-3.1-8b-instruct";
  const result = await env.AI.run(model, { messages, max_tokens: 800 });
  const text =
    (result && result.response) ||
    (result && result.choices && result.choices[0] && result.choices[0].message && result.choices[0].message.content);
  if (!text) throw new Error("пустой ответ Workers AI");
  return { text, provider: "cloudflare:" + model };
}

async function askOpenAICompatible(url, key, model, messages, providerName, extraHeaders) {
  const res = await fetch(url, {
    method: "POST",
    headers: Object.assign(
      { "Content-Type": "application/json", Authorization: "Bearer " + key },
      extraHeaders || {}
    ),
    body: JSON.stringify({ model, messages, temperature: 0.5, max_tokens: 800 })
  });

  if (!res.ok) {
    const detail = (await res.text()).slice(0, 160);
    throw new Error(providerName + " ответил " + res.status + ": " + detail);
  }

  const data = await res.json();
  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!text) throw new Error("пустой ответ " + providerName);
  return { text, provider: providerName };
}

async function askGroq(env, messages) {
  if (!env.GROQ_API_KEY) throw new Error("Groq не настроен");
  return askOpenAICompatible(
    "https://api.groq.com/openai/v1/chat/completions",
    env.GROQ_API_KEY,
    env.GROQ_MODEL || "llama-3.3-70b-versatile",
    messages,
    "groq"
  );
}

async function askOpenRouter(env, messages) {
  if (!env.OPENROUTER_API_KEY) throw new Error("OpenRouter не настроен");
  return askOpenAICompatible(
    "https://openrouter.ai/api/v1/chat/completions",
    env.OPENROUTER_API_KEY,
    env.OPENROUTER_MODEL || "meta-llama/llama-3.3-70b-instruct:free",
    messages,
    "openrouter",
    { "HTTP-Referer": env.SITE_URL || "https://likekprojects.github.io", "X-Title": "LikeEF" }
  );
}

async function askPollinations(env, messages) {
  const model = env.POLLINATIONS_MODEL || "openai";
  const res = await fetch("https://text.pollinations.ai/openai", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages, temperature: 0.5 })
  });

  if (!res.ok) {
    const detail = (await res.text()).slice(0, 160);
    throw new Error("pollinations ответил " + res.status + ": " + detail);
  }

  const data = await res.json();
  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!text) throw new Error("пустой ответ pollinations");
  return { text, provider: "pollinations:" + model };
}

// GigaChat: свой OAuth, токен живёт 30 минут, поэтому кешируем в памяти изолята.
let gigaToken = { value: "", expires: 0 };

async function gigaChatToken(env) {
  if (gigaToken.value && Date.now() < gigaToken.expires - 60000) return gigaToken.value;

  const authKey = env.GIGACHAT_AUTH_KEY;
  const clientId = env.GIGACHAT_CLIENT_ID;
  const clientSecret = env.GIGACHAT_CLIENT_SECRET;

  let basic;
  if (authKey) basic = authKey.trim();
  else if (clientId && clientSecret) basic = btoa(clientId.trim() + ":" + clientSecret.trim());
  else throw new Error("GigaChat не настроен");

  const res = await fetch("https://ngw.devices.sberbank.ru:9443/api/v2/oauth", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      RqUID: crypto.randomUUID(),
      Authorization: "Basic " + basic
    },
    body: "scope=" + (env.GIGACHAT_SCOPE || "GIGACHAT_API_PERS")
  });

  if (!res.ok) {
    const detail = (await res.text()).slice(0, 160);
    throw new Error("GigaChat OAuth " + res.status + ": " + detail);
  }

  const data = await res.json();
  if (!data || !data.access_token) throw new Error("GigaChat не выдал токен");

  gigaToken = {
    value: data.access_token,
    expires: data.expires_at ? Number(data.expires_at) : Date.now() + 25 * 60 * 1000
  };
  return gigaToken.value;
}

async function askGigaChat(env, messages) {
  const token = await gigaChatToken(env);
  const res = await fetch("https://gigachat.devices.sberbank.ru/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: "Bearer " + token
    },
    body: JSON.stringify({
      model: env.GIGACHAT_MODEL || "GigaChat",
      messages,
      temperature: 0.5,
      max_tokens: 800
    })
  });

  if (!res.ok) {
    const detail = (await res.text()).slice(0, 160);
    throw new Error("gigachat ответил " + res.status + ": " + detail);
  }

  const data = await res.json();
  const text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!text) throw new Error("пустой ответ gigachat");
  return { text, provider: "gigachat:" + (env.GIGACHAT_MODEL || "GigaChat") };
}

async function askGemini(env, messages) {
  const key = env.GEMINI_API_KEY;
  if (!key) throw new Error("Gemini не настроен");
  const model = env.GEMINI_MODEL || "gemini-2.5-flash";

  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n");

  const contents = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }]
    }));

  const body = {
    contents,
    generationConfig: { temperature: 0.5, maxOutputTokens: 800 }
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };

  const res = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) +
      ":generateContent",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body)
    }
  );

  if (!res.ok) {
    const detail = (await res.text()).slice(0, 160);
    throw new Error("gemini ответил " + res.status + ": " + detail);
  }

  const data = await res.json();
  const candidate = data && data.candidates && data.candidates[0];
  const parts = (candidate && candidate.content && candidate.content.parts) || [];
  const text = parts
    .map((p) => p.text || "")
    .join("")
    .trim();
  if (!text) throw new Error("пустой ответ gemini");
  return { text, provider: "gemini:" + model };
}

/* ---------- Википедия как источник ---------- */

const WIKI_API = "https://ru.wikipedia.org/w/api.php";
const WIKI_UA = "LikeEF/1.0 (+https://likekprojects.github.io/lk-likeef/)";

const WIKI_STOP = new Set([
  "что", "такое", "это", "как", "скажи", "слово", "ответь", "пожалуйста", "мне", "для",
  "про", "чем", "кто", "где", "когда", "почему", "зачем", "какой", "какая", "какие",
  "можно", "нужно", "дай", "объясни", "кратко", "одним", "двумя", "предложениями",
  "перескажи", "текст", "текста", "расскажи", "будет", "если", "есть", "быть",
  "сколько", "число", "числом", "ответ", "умножить", "прибавь", "плюс", "минус",
  "разделить", "стоит", "нужен", "нужна", "можешь", "помоги", "помочь",
  "предложением", "предложение", "словом", "фразой", "кратко"
]);

function wikiKeywords(query) {
  return (String(query).toLowerCase().match(/[a-zа-яё0-9]{4,}/gi) || [])
    .filter(function (w) { return !WIKI_STOP.has(w); });
}

function wikiRelevant(words, hit) {
  if (!words.length) return false;
  const title = String(hit.title || "").toLowerCase();

  return words.some(function (w) {
    const stem = w.length > 6 ? w.slice(0, w.length - 2) : w;
    return title.indexOf(stem) !== -1;
  });
}

async function wikiLookup(query) {
  const q = String(query || "").slice(0, 200).trim();
  if (q.length < 3) return null;

  const words = wikiKeywords(q);
  const searchQuery = words.length ? words.join(" ") : q;

  const searchUrl =
    WIKI_API + "?action=query&list=search&format=json&origin=*&srlimit=3&srsearch=" + encodeURIComponent(searchQuery);

  const sres = await fetch(searchUrl, {
    headers: { "User-Agent": WIKI_UA },
    signal: AbortSignal.timeout(4000)
  });
  if (!sres.ok) return null;

  const sdata = await sres.json();
  const hits = (sdata && sdata.query && sdata.query.search) || [];
  const hit = hits.filter(function (h) { return wikiRelevant(words, h); })[0];
  if (!hit) return null;

  const extractUrl =
    WIKI_API +
    "?action=query&prop=extracts&exintro=1&explaintext=1&redirects=1&format=json&origin=*&titles=" +
    encodeURIComponent(hit.title);

  const eres = await fetch(extractUrl, {
    headers: { "User-Agent": WIKI_UA },
    signal: AbortSignal.timeout(4000)
  });
  if (!eres.ok) return null;

  const edata = await eres.json();
  const pages = edata && edata.query && edata.query.pages;
  const first = pages ? pages[Object.keys(pages)[0]] : null;
  const extract = first && first.extract ? String(first.extract).trim().slice(0, 1500) : "";
  if (!extract) return null;

  return {
    title: hit.title,
    extract,
    url: "https://ru.wikipedia.org/?curid=" + hit.pageid
  };
}

function providerChain(env) {
  const configured = (env.PROVIDER_ORDER || "gigachat,pollinations,cloudflare,groq,openrouter")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const map = {
    gemini: (m) => askGemini(env, m),
    gigachat: (m) => askGigaChat(env, m),
    pollinations: (m) => askPollinations(env, m),
    cloudflare: () => askWorkersAI(env, null),
    groq: (m) => askGroq(env, m),
    openrouter: (m) => askOpenRouter(env, m)
  };

  return configured.filter((name) => map[name]).map((name) => ({ name, run: map[name] }));
}

/* ---------- обработчики ---------- */

async function handleChat(request, env, cors) {
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: "Некорректный JSON" }, 400, cors);
  }

  const messages = buildMessages(body || {});

  let wiki = null;
  try {
    wiki = await wikiLookup((body && body.prompt) || (body && body.context) || "");
  } catch (e) {
    wiki = null;
  }
  if (wiki && messages.length) {
    const last = messages[messages.length - 1];
    last.content +=
      "\n\nСправка из Википедии («" + wiki.title + "»):\n" + wiki.extract +
      "\n\nОпирайся на справку, если она отвечает на вопрос. Если не отвечает — скажи прямо и не выдумывай.";
  }

  const chain = providerChain(env);
  if (!chain.length) {
    return json({ error: "Ни один провайдер не настроен" }, 503, cors);
  }

  const errors = [];
  for (const provider of chain) {
    try {
      const result = provider.name === "cloudflare"
        ? await askWorkersAI(env, messages)
        : await provider.run(messages);
      return json(
        {
          answer: String(result.text),
          provider: result.provider,
          source: wiki ? { title: wiki.title, url: wiki.url } : null
        },
        200,
        cors
      );
    } catch (e) {
      errors.push(provider.name + ": " + (e && e.message ? e.message : String(e)));
    }
  }

  return json(
    { error: "Все провайдеры недоступны", details: errors },
    502,
    cors
  );
}

function sseToTextStream(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";

  return new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) {
          controller.close();
          return;
        }

        buffer += decoder.decode(value, { stream: true });
        let out = "";
        let idx;

        while ((idx = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, idx).trim();
          buffer = buffer.slice(idx + 1);
          if (!line.startsWith("data:")) continue;

          const payload = line.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;

          try {
            const parsed = JSON.parse(payload);
            if (typeof parsed.response === "string") out += parsed.response;
          } catch (e) {
            // неполная строка: дождёмся следующего куска
          }
        }

        if (out) controller.enqueue(encoder.encode(out));
      } catch (err) {
        controller.error(err);
      }
    },
    cancel() {
      return reader.cancel();
    }
  });
}

async function handleChatStream(request, env, cors) {
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: "Некорректный JSON" }, 400, cors);
  }

  if (!env.AI) {
    return json({ error: "Потоковый ответ недоступен" }, 503, cors);
  }

  const messages = buildMessages(body || {});

  let wiki = null;
  try {
    wiki = await wikiLookup((body && body.prompt) || (body && body.context) || "");
  } catch (e) {
    wiki = null;
  }
  if (wiki && messages.length) {
    const last = messages[messages.length - 1];
    last.content +=
      "\n\nСправка из Википедии («" + wiki.title + "»):\n" + wiki.extract +
      "\n\nОпирайся на справку, если она отвечает на вопрос. Если не отвечает — скажи прямо и не выдумывай.";
  }

  const model = env.AI_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

  let stream;
  try {
    stream = await env.AI.run(model, { messages, max_tokens: 800, stream: true });
  } catch (e) {
    return json({ error: "Модель недоступна", detail: String((e && e.message) || e) }, 502, cors);
  }

  if (!stream || typeof stream.getReader !== "function") {
    return json({ error: "Поток недоступен" }, 502, cors);
  }

  const headers = Object.assign({}, cors, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store"
  });
  if (wiki) {
    headers["X-Source-Title"] = encodeURIComponent(wiki.title);
    headers["X-Source-Url"] = wiki.url;
  }

  return new Response(sseToTextStream(stream), { status: 200, headers });
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    if (url.pathname === "/api/health") {
      return json(
        {
          ok: true,
          providers: {
            gemini: !!env.GEMINI_API_KEY,
            gigachat: !!(env.GIGACHAT_AUTH_KEY || (env.GIGACHAT_CLIENT_ID && env.GIGACHAT_CLIENT_SECRET)),
            pollinations: true,
            cloudflare: !!env.AI,
            groq: !!env.GROQ_API_KEY,
            openrouter: !!env.OPENROUTER_API_KEY
          },
          rateLimit: env.RATE_LIMIT ? parseInt(env.RATE_LIMIT_PER_HOUR || "20", 10) : null
        },
        200,
        cors
      );
    }

    if (url.pathname === "/api/chat/stream" || url.pathname === "/api/chat-stream") {
      if (request.method !== "POST") return json({ error: "Метод не поддерживается" }, 405, cors);
      const streamIp = request.headers.get("CF-Connecting-IP") || "unknown";
      const streamLimit = await rateLimit(env, streamIp);
      if (!streamLimit.ok) {
        return json({ error: "Слишком много запросов. Попробуйте позже.", limit: streamLimit.limit }, 429, cors);
      }
      return handleChatStream(request, env, cors);
    }

    if (url.pathname === "/api/chat" && request.method === "POST") {
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const limit = await rateLimit(env, ip);
      if (!limit.ok) {
        return json(
          { error: "Слишком много запросов. Попробуйте позже.", limit: limit.limit },
          429,
          cors
        );
      }
      const response = await handleChat(request, env, cors);
      if (limit.left !== null) response.headers.set("X-RateLimit-Left", String(limit.left));
      return response;
    }

    return json({ error: "Не найдено" }, 404, cors);
  }
};
