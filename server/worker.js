// LikeEF API v2 — прослойка между сайтом и бесплатными ИИ-провайдерами.
// Ключи живут здесь, в переменных окружения, а не в браузере.
//
// Текст:  Workers AI (Llama 4 Scout) → pollinations → gemini (если есть ключ)
// Картинки: Flux в Workers AI, запасной — pollinations image.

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

  const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);

  let allow = "";
  if (!allowed.length) allow = origin || "*";
  else if (allowed.includes("*")) allow = "*";
  else if (allowed.includes(origin)) allow = origin;
  else if (isLocal) allow = origin;

  return {
    "Access-Control-Allow-Origin": allow || allowed[0] || "",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Expose-Headers": "X-RateLimit-Left, X-Provider, X-Prompt-Used, X-Image-Seed",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}

async function rateLimit(env, ip, limitOverride, prefix) {
  if (!env.RATE_LIMIT) return { ok: true, left: null };
  const limit = limitOverride || parseInt(env.RATE_LIMIT_PER_HOUR || "100", 10);
  const bucket = new Date().toISOString().slice(0, 13);
  const key = "rl:" + (prefix || "chat") + ":" + ip + ":" + bucket;

  try {
    const current = parseInt((await env.RATE_LIMIT.get(key)) || "0", 10);
    if (current >= limit) return { ok: false, left: 0, limit };
    await env.RATE_LIMIT.put(key, String(current + 1), { expirationTtl: 3700 });
    return { ok: true, left: Math.max(0, limit - current - 1), limit };
  } catch (e) {
    return { ok: true, left: null };
  }
}

const BASE_PROMPT =
  "Ты — LikeEF, ИИ-ассистент от LK. Отвечай по-русски, кратко и по делу: без вступлений, " +
  "извинений, повторения вопроса и «конечно, давай сделаем». Сразу суть.\n" +
  "Простые вопросы — 1–3 предложения. Длинно — только если просят код, план, инструкцию или файл.\n" +
  "Факты не выдумывай. Если не знаешь или не уверен — скажи прямо.\n" +
  "Оформляй markdown: короткие списки, **жирный** только для главного.\n\n" +
  "Артефакты:\n" +
  "• Код — в блоке ```язык, первая строка — имя файла комментарием: `// script.js`, `<!-- index.html -->`, `# main.py`.\n" +
  "• Игра или сайт — один самодостаточный HTML-файл: HTML + CSS + JS вместе, без внешних библиотек, CDN и запросов в сеть. " +
  "Управление мышью/клавиатурой и касанием, адаптивная вёрстка, сразу играбельно.\n" +
  "• Документ (txt, md, csv, json) — готовое содержимое в блоке с именем файла.\n" +
  "Внутри файла не должно быть пояснений — только сам код или содержимое.\n" +
  "Если просят собрать программу в EXE — верни один компилируемый файл Program.cs на C# (WinForms, .NET 10), " +
  "приложение само отправит его локальному сборщику. Для простых страниц и игр по-прежнему давай HTML-файл.\n" +
  "Если задача непонятна — задай один короткий уточняющий вопрос.";

const MODE_PROMPTS = {
  agent:
    "\n\nТы — LikeEF Agent: выполняешь задачи на компьютере пользователя через локальные инструменты.\n" +
    "Чтобы вызвать инструмент, напиши коротко (одна строка), что делаешь, затем отдельным блоком:\n" +
    "```tool\n{\"name\":\"shell\",\"args\":{\"command\":\"Get-ChildItem\"}}\n```\n" +
    "Инструменты:\n" +
    "• sys {} — сведения о компьютере и путь рабочей папки.\n" +
    "• fs.list {\"path\":\"...\"} — список файлов; fs.read {\"path\":\"...\"} — прочитать текст; fs.write {\"path\":\"...\",\"content\":\"...\"} — записать файл; fs.mkdir {\"path\":\"...\"}; fs.delete {\"path\":\"...\",\"recursive\":false}.\n" +
    "• shell {\"command\":\"...\",\"cwd\":\"...\"} — выполнить команду PowerShell.\n" +
    "• search {\"query\":\"...\"} — поиск в интернете: вернёт заголовки, ссылки и описания. Для фактов открой 1–2 ссылки через http {\"url\":\"...\",\"text\":true}.\n" +
    "• http {\"url\":\"...\",\"text\":true} — GET-запрос и текст страницы. Курсы ЦБ: https://www.cbr-xml-daily.ru/daily_json.js; погода: https://api.open-meteo.com/v1/forecast?latitude=55.75&longitude=37.62&current=temperature_2m.\n" +
    "• download {\"url\":\"...\",\"filename\":\"...\"} — скачать файл в рабочую папку.\n" +
    "• doc {\"format\":\"docx|xlsx|pdf|md|txt|csv|html\",\"filename\":\"...\",\"title\":\"...\",\"lines\":[\"...\"],\"rows\":[[\"...\"]]} — создать документ.\n" +
    "• screen {} — скриншот экрана; open {\"path\":\"...\"} или {\"url\":\"...\"} — открыть.\n" +
    "Рабочая папка — Documents\\LK-Agent: простое имя файла (привет.txt) кладётся туда. Префиксы Desktop\\, Documents\\, Downloads\\ ведут в настоящие Рабочий стол, Документы и Загрузки.\n" +
    "Правила: один блок tool на шаг. После выполнения придёт сообщение «Результат инструмента ...» — продолжай, пока задача не решена. " +
    "Не утверждай, что действие выполнено, пока не получил результат инструмента. " +
    "Не выдумывай результаты, не вызывай инструменты без нужды, не удаляй файлы без прямой просьбы. " +
    "В конце — 1–2 строки: что сделано и где лежит результат.",
  exe:
    "\n\nЗадача: программа для Windows, которую соберут в EXE. Верни ОДИН файл Program.cs на C# для .NET 10 WinForms. " +
    "Требования: подключай каждый namespace через using (System, System.Drawing, System.Windows.Forms и др.); " +
    "все классы в одном файле; обязателен [STAThread] static void Main() с Application.SetHighDpiMode(HighDpiMode.PerMonitorV2), " +
    "Application.EnableVisualStyles(), Application.SetCompatibleTextRenderingDefault(false) и Application.Run(form); " +
    "без NuGet, без внешних файлов, картинок, БД и сети; интерфейс создавай кодом, размер окна задавай явно. " +
    "Разрешены только System.Windows.Forms, System.Drawing и стандартные типы: не используй System.Data, System.IO, System.Net, System.Xml. " +
    "Первая строка блока — имя файла, например // Calculator.cs. После блока — одна короткая строка, что делает программа.",
  game:
    "\n\nЗадача: игра. Верни один HTML-файл в блоке ```html (первая строка `<!-- game.html -->`). " +
    "Требования: холст или DOM на весь экран и адаптивно; без внешних ресурсов; управление стрелками/WASD и касанием " +
    "(свайпы или экранные кнопки); счёт; экран «Игра окончена» с кнопкой «Заново» вместо alert(); " +
    "цикл через requestAnimationFrame; на старте игра не должна сразу проигрываться. " +
    "После файла — 2–3 строки: цель и управление.",
  file:
    "\n\nЗадача: создать файл. Верни только содержимое файла в одном блоке кода, первая строка — имя файла. " +
    "Ничего не объясняй до или после, кроме одной короткой строки.",
  site:
    "\n\nЗадача: сайт или страница. Верни один HTML-файл в блоке ```html (первая строка `<!-- index.html -->`), " +
    "все стили и скрипты внутри, без внешних зависимостей. После блока — одна строка о том, что получилось.",
  video:
    "\n\nЗадача: раскадровка для видео. Разбей идею на 5 кадров. Верни ТОЛЬКО JSON-массив без markdown и пояснений: " +
    '[{"prompt":"english prompt for image generation","caption":"русская подпись до 55 символов"}, ...] ' +
    "Промпты — кинематографичные, одинаковый стиль и персонажи во всех кадрах.",
  apk:
    "\n\nЗадача: Android-приложение, которое соберут в APK. Верни ОДИН файл MainActivity.java в блоке ```java. " +
    "Обязательно: `package com.lk.app;` и `public class MainActivity extends android.app.Activity` с методом `protected void onCreate(Bundle savedInstanceState)`. " +
    "Интерфейс строй ТОЛЬКО кодом (LinearLayout, TextView, Button, EditText и т.п.), без XML-разметки, без R.*, без androidx, без внешних библиотек — только android.* и java.*. " +
    "minSdk 24, targetSdk 34. Первая строка блока — `// MainActivity.java`. После блока — одна короткая строка, что делает приложение.",
  script:
    "\n\nЗадача: готовый скрипт. Верни ОДИН файл в одном блоке кода, первая строка блока — имя файла комментарием. " +
    "Батник: ```bat и первая строка `:: name.bat`. PowerShell: ```powershell и `# name.ps1`. Python: ```python и `# name.py`. " +
    "JS: ```javascript и `// name.js`. VBS: ```vbscript и `' name.vbs`. Только код, без пояснений до/после (кроме одной строки).",
  datapack:
    "\n\nЗадача: датапак Minecraft 1.21. Верни каждый файл отдельным блоком кода; первая строка каждого блока — комментарий с путём файла относительно корня датапака (мы её уберём): " +
    "`# pack.mcmeta`, `# data/lk/function/hello.mcfunction`, `# data/minecraft/tags/function/load.json`. " +
    "Для 1.21: pack.mcmeta = {\"pack\":{\"pack_format\":48,\"description\":\"...\"}}, функции лежат в data/<ns>/function/*.mcfunction, теги — в data/minecraft/tags/function/. " +
    "Если просят другую версию — используй её pack_format и путь functions вместо function. Никаких пояснений внутри файлов, кроме комментариев.",
  song:
    "\n\nЗадача: сочинить песню. Верни ТОЛЬКО JSON без markdown и пояснений: " +
    '{"title":"Название","style":"pop","bpm":110,"lines":["строка 1","строка 2", ...]} ' +
    "style: pop, rock, rap, calm или dance. Ровно 8 коротких строк на языке пользователя, с рифмой и смыслом. Никаких других полей и текста.",
  short:
    "\n\nОтвечай максимально кратко: одна-две фразы, без списков."
};

const LANG_PROMPTS = {
  csharp:
    "\n\nЯзык: C# (.NET 10). Для оконной программы — WinForms, для консольной — Console без WinForms. Один файл .cs.",
  python:
    "\n\nЯзык: Python 3, только стандартная библиотека. Для интерфейса — tkinter. Один файл .py, первая строка — комментарий с именем файла.",
  java:
    "\n\nЯзык: Java. Один файл .java с одним public class и public static void main; для интерфейса — Swing (javax.swing), без внешних библиотек. Имя public class совпадает с именем файла.",
  html:
    "\n\nЯзык: HTML + CSS + JavaScript в одном файле .html, без внешних библиотек и CDN.",
  cpp:
    "\n\nЯзык: C++17, только стандартная библиотека, один файл .cpp с функцией main."
};

const EXE_PROMPTS = {
  python:
    "\n\nЗадача: программа для Windows, которую соберут в EXE через PyInstaller. Верни ОДИН файл .py: " +
    "GUI на tkinter (без консольного ввода), только стандартная библиотека, без внешних файлов и сети; " +
    "точка входа `if __name__ == \"__main__\":`, размер окна задавай явно. Первая строка — `# app.py`. " +
    "После блока — одна короткая строка.",
  java:
    "\n\nЗадача: программа для Windows, которую соберут в исполняемый .jar. Верни ОДИН файл .java: " +
    "один public class с public static void main, интерфейс на Swing (JFrame), только JDK, без внешних библиотек; " +
    "имя public class совпадает с именем файла. Первая строка — `// App.java`. После блока — одна короткая строка.",
  html:
    "\n\nСборка в EXE для HTML недоступна: верни один .html файл, как обычно.",
  cpp:
    "\n\nСборка в EXE для C++ на этой машине недоступна: верни один .cpp файл с main."
};

function buildMessages(body) {
  const mode = String(body.mode || "chat");
  const lang = String(body.lang || "auto").toLowerCase();
  let extra = MODE_PROMPTS[mode] || "";

  if (mode === "exe") {
    if (lang === "python") extra = EXE_PROMPTS.python;
    else if (lang === "java") extra = EXE_PROMPTS.java;
    else if (lang === "html") extra = MODE_PROMPTS.site + EXE_PROMPTS.html;
    else if (lang === "cpp") extra = EXE_PROMPTS.cpp;
    else extra = MODE_PROMPTS.exe;
  } else if (LANG_PROMPTS[lang]) {
    extra += LANG_PROMPTS[lang];
  }

  const messages = [{ role: "system", content: BASE_PROMPT + extra }];

  const history = Array.isArray(body.history) ? body.history.slice(-12) : [];
  history.forEach((m) => {
    if (!m || !m.role || !m.content) return;
    if (m.role !== "user" && m.role !== "assistant") return;
    messages.push({ role: m.role, content: String(m.content).slice(0, 6000) });
  });

  const prompt = (body.prompt || "").toString().slice(0, 6000);
  messages.push({ role: "user", content: prompt || "Привет" });
  return messages;
}

/* ---------- провайдеры ---------- */

async function askPollinations(env, messages, opts) {
  const model = env.POLLINATIONS_MODEL || "openai-fast";
  const res = await fetch("https://text.pollinations.ai/openai", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages,
      temperature: (opts && opts.temperature) || 0.6,
      max_tokens: (opts && opts.maxTokens) || 4096,
      stream: !!(opts && opts.stream)
    }),
    signal: AbortSignal.timeout((opts && opts.timeout) || 90000)
  });

  if (!res.ok) {
    const detail = (await res.text()).slice(0, 160);
    throw new Error("pollinations ответил " + res.status + ": " + detail);
  }
  return res;
}

async function askPollinationsText(env, messages, opts) {
  const res = await askPollinations(env, messages, opts);
  const data = await res.json();
  const text =
    data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!text) throw new Error("пустой ответ pollinations");
  return { text, provider: "pollinations:" + (data.model || env.POLLINATIONS_MODEL || "openai-fast") };
}

function aiText(result) {
  if (!result) return "";
  const choice = result.choices && result.choices[0];
  const content = choice && choice.message && choice.message.content;

  if (typeof content === "string" && content.trim()) return content;
  if (Array.isArray(content)) {
    const joined = content.map((p) => (p && (p.text || p.content)) || "").join("");
    if (joined.trim()) return joined;
  }
  if (typeof result.response === "string" && result.response.trim()) return result.response;
  if (result.response != null) {
    try {
      return JSON.stringify(result.response);
    } catch (e) {
      return "";
    }
  }
  return "";
}

async function askWorkersAI(env, messages) {
  if (!env.AI) throw new Error("Workers AI не подключён");
  const model = env.AI_FAST_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
  const result = await env.AI.run(model, { messages, max_tokens: 4096 });
  const text = aiText(result);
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
    body: JSON.stringify({ model, messages, temperature: 0.6, max_tokens: 4096 }),
    signal: AbortSignal.timeout(90000)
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
      temperature: 0.6,
      max_tokens: 2048
    }),
    signal: AbortSignal.timeout(90000)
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
    generationConfig: { temperature: 0.6, maxOutputTokens: 4096 }
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };

  const res = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) +
      ":generateContent",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90000)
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

function providerChain(env) {
  const configured = (env.PROVIDER_ORDER || "cloudflare,pollinations,gemini,groq,openrouter,gigachat")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const map = {
    pollinations: (m) => askPollinationsText(env, m),
    gemini: (m) => askGemini(env, m),
    gigachat: (m) => askGigaChat(env, m),
    cloudflare: (m) => askWorkersAI(env, m),
    groq: (m) => askGroq(env, m),
    openrouter: (m) => askOpenRouter(env, m)
  };

  return configured.filter((name) => map[name]).map((name) => ({ name, run: map[name] }));
}

/* ---------- поток ---------- */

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
            const choice = parsed.choices && parsed.choices[0];
            if (choice && choice.delta && typeof choice.delta.content === "string" && choice.delta.content) {
              out += choice.delta.content;
            } else if (typeof parsed.response === "string" && parsed.response) {
              out += parsed.response;
            } else if (choice && choice.message && typeof choice.message.content === "string") {
              out += choice.message.content;
            }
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

async function aiStreamWithTimeout(env, model, opts, timeoutMs) {
  const stream = await env.AI.run(model, opts);
  if (!stream || typeof stream.getReader !== "function") throw new Error("no stream");
  const reader = stream.getReader();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { reader.cancel(); } catch (e) {}
      reject(new Error("ai first-chunk timeout"));
    }, timeoutMs);
  });
  let first;
  try {
    first = await Promise.race([reader.read(), timeout]);
  } finally {
    clearTimeout(timer);
  }
  if (first.done) return new ReadableStream({ start(c) { c.close(); } });
  return new ReadableStream({
    start(controller) { controller.enqueue(first.value); },
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) { controller.close(); return; }
        controller.enqueue(value);
      } catch (e) { controller.error(e); }
    },
    cancel() { return reader.cancel(); }
  });
}

async function handleChatStream(request, env, cors) {
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: "Некорректный JSON" }, 400, cors);
  }

  const messages = buildMessages(body || {});
  const chatMode = String((body && body.mode) || "chat");
  const big = chatMode === "game" || chatMode === "site" || chatMode === "file" || chatMode === "exe" || chatMode === "agent" || chatMode === "apk" || chatMode === "script" || chatMode === "datapack";

  // 1. Workers AI: сильная модель первой, затем быстрые запасные — каждая с таймаутом на первый токен.
  const SMART_MODEL = env.AI_SMART_MODEL || "@cf/openai/gpt-oss-120b";
  const FAST_MODEL = env.AI_FAST_MODEL || "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
  const CODER_MODEL = env.AI_CODER_MODEL || "@cf/qwen/qwen2.5-coder-32b-instruct";
  const ULTRA_FAST = "@cf/meta/llama-3.1-8b-instruct-fast";
  const SLOW_MODEL = env.AI_MODEL || "@cf/meta/llama-4-scout-17b-16e-instruct";

  const codeMode = chatMode === "exe" || chatMode === "apk" || chatMode === "site" || chatMode === "game" || chatMode === "script";
  const models = [];
  if (codeMode) models.push(CODER_MODEL);
  models.push(FAST_MODEL);
  models.push(ULTRA_FAST);
  if (big) models.push(SLOW_MODEL);

  if (env.AI) {
    // 1.1. Умная модель (gpt-oss-120b): не-потоковый вызов, ответ отдаём сразу готовым текстом.
    // Потоковый режим этой модели через привязку Workers AI приходит пустым, поэтому так надёжнее.
    try {
      const smartPromise = (async () => {
        try {
          return await env.AI.run(SMART_MODEL, {
            messages,
            max_tokens: big ? 8000 : 3000,
            reasoning_effort: "low"
          });
        } catch (e1) {
          return await env.AI.run(SMART_MODEL, { messages, max_tokens: big ? 8000 : 3000 });
        }
      })();
      const smartResult = await Promise.race([
        smartPromise,
        new Promise((_, rej) => setTimeout(() => rej(new Error("smart timeout")), 60000))
      ]);
      const smartText = aiText(smartResult).trim();
      if (smartText) {
        const headers = Object.assign({}, cors, {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Provider": "cloudflare:" + SMART_MODEL
        });
        return new Response(smartText, { status: 200, headers });
      }
    } catch (e) {
      // умная модель не ответила — переходим к быстрым потоковым моделям
    }

    for (const model of models) {
      try {
        const stream = await aiStreamWithTimeout(env, model, {
          messages,
          max_tokens: big ? 6000 : 2048,
          stream: true
        }, 6500);
        const headers = Object.assign({}, cors, {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Provider": "cloudflare:" + model
        });
        return new Response(sseToTextStream(stream), { status: 200, headers });
      } catch (e) {
        // пробуем следующую модель
      }
    }
  }

  // 2. Pollinations: сильная модель, но бесплатный лимит жёсткий.
  try {
    const res = await askPollinations(env, messages, { stream: true, maxTokens: big ? 6000 : 4096 });
    const headers = Object.assign({}, cors, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Provider": "pollinations"
    });
    return new Response(sseToTextStream(res.body), { status: 200, headers });
  } catch (e) {
    // идём дальше
  }

  // 3. Обычный запрос с фолбэком по цепочке — отдаём одним куском.
  const chain = providerChain(env);
  const errors = [];
  for (const provider of chain) {
    try {
      const result = await Promise.race([provider.run(messages), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 20000))]);
      const headers = Object.assign({}, cors, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Provider": result.provider
      });
      return new Response(result.text, { status: 200, headers });
    } catch (e) {
      errors.push(provider.name + ": " + (e && e.message ? e.message : String(e)));
    }
  }

  return json({ error: "Все провайдеры недоступны", details: errors }, 502, cors);
}

async function handleChat(request, env, cors) {
  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ error: "Некорректный JSON" }, 400, cors);
  }

  const messages = buildMessages(body || {});
  const chain = providerChain(env);
  if (!chain.length) {
    return json({ error: "Ни один провайдер не настроен" }, 503, cors);
  }

  const errors = [];
  for (const provider of chain) {
    try {
      const result = await Promise.race([provider.run(messages), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 20000))]);
      return json(
        { answer: String(result.text), provider: result.provider },
        200,
        Object.assign({}, cors, { "X-Provider": result.provider })
      );
    } catch (e) {
      errors.push(provider.name + ": " + (e && e.message ? e.message : String(e)));
    }
  }

  return json({ error: "Все провайдеры недоступны", details: errors }, 502, cors);
}

/* ---------- картинки ---------- */

function clampInt(value, min, max, fallback) {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

async function enhancePrompt(env, prompt) {
  const messages = [
    {
      role: "system",
      content:
        "Ты превращаешь описание картинки в промпт для генератора изображений (Flux). " +
        "Отвечай только промптом на английском, одной строкой, без кавычек и пояснений. " +
        "Добавляй стиль, свет, композицию, качество."
    },
    { role: "user", content: prompt }
  ];

  let text = "";
  try {
    if (env.AI) {
      const model = env.AI_MODEL || "@cf/meta/llama-4-scout-17b-16e-instruct";
      const result = await env.AI.run(model, { messages, max_tokens: 160 });
      text = aiText(result);
    }
  } catch (e) {
    text = "";
  }

  if (!text) {
    try {
      const result = await askPollinationsText(env, messages, { temperature: 0.7, maxTokens: 200, timeout: 20000 });
      text = result.text || "";
    } catch (e) {
      text = "";
    }
  }

  return String(text)
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\s+/g, " ")
    .slice(0, 600) || prompt;
}

async function handleImage(request, env, cors) {
  const url = new URL(request.url);
  const prompt = (url.searchParams.get("prompt") || "").slice(0, 800).trim();
  if (!prompt) return json({ error: "Нет описания" }, 400, cors);

  const seed = url.searchParams.get("seed") || String(Math.floor(Math.random() * 1e9));
  const model = url.searchParams.get("model") || "flux";

  let finalPrompt = prompt;
  if (url.searchParams.get("enhance") === "1") {
    try {
      finalPrompt = await enhancePrompt(env, prompt);
    } catch (e) {
      finalPrompt = prompt;
    }
  }

  // Основной генератор — Flux в Workers AI: без ключей, работает с серверных IP.
  if (env.AI) {
    try {
      const result = await env.AI.run("@cf/black-forest-labs/flux-1-schnell", {
        prompt: finalPrompt.slice(0, 600),
        steps: 4
      });
      const b64 = result && result.image;
      if (b64) {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const headers = Object.assign({}, cors, {
          "Content-Type": "image/jpeg",
          "Cache-Control": "public, max-age=86400",
          "X-Prompt-Used": encodeURIComponent(finalPrompt.slice(0, 200)),
          "X-Image-Seed": String(seed)
        });
        return new Response(bytes, { status: 200, headers });
      }
    } catch (e) {
      // переходим к запасному генератору
    }
  }

  const width = clampInt(url.searchParams.get("w"), 256, 1536, 1024);
  const height = clampInt(url.searchParams.get("h"), 256, 1536, 1024);

  const target =
    "https://image.pollinations.ai/prompt/" +
    encodeURIComponent(finalPrompt) +
    "?width=" + width + "&height=" + height +
    "&nologo=true&model=" + encodeURIComponent(model) +
    "&seed=" + encodeURIComponent(seed) +
    "&enhance=false&safe=false";

  let res;
  try {
    res = await fetch(target, { signal: AbortSignal.timeout(90000) });
  } catch (e) {
    return json({ error: "Генератор не ответил", detail: String((e && e.message) || e) }, 504, cors);
  }

  if (!res.ok) {
    return json({ error: "Генератор недоступен", status: res.status }, 502, cors);
  }

  const headers = Object.assign({}, cors, {
    "Content-Type": res.headers.get("Content-Type") || "image/jpeg",
    "Cache-Control": "public, max-age=86400",
    "X-Prompt-Used": encodeURIComponent(finalPrompt.slice(0, 200)),
    "X-Image-Seed": String(seed)
  });
  return new Response(res.body, { status: 200, headers });
}

/* ---------- маршруты ---------- */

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
          model: env.AI_MODEL || env.POLLINATIONS_MODEL || "llama",
          fastModel: env.AI_FAST_MODEL || null,
          coderModel: env.AI_CODER_MODEL || null,
          build: "fast-1",
          providers: {
            pollinations: true,
            gemini: !!env.GEMINI_API_KEY,
            gigachat: !!(env.GIGACHAT_AUTH_KEY || (env.GIGACHAT_CLIENT_ID && env.GIGACHAT_CLIENT_SECRET)),
            cloudflare: !!env.AI,
            groq: !!env.GROQ_API_KEY,
            openrouter: !!env.OPENROUTER_API_KEY
          },
          rateLimit: env.RATE_LIMIT ? parseInt(env.RATE_LIMIT_PER_HOUR || "100", 10) : null
        },
        200,
        cors
      );
    }

    if (url.pathname === "/api/image") {
      if (request.method !== "GET") return json({ error: "Метод не поддерживается" }, 405, cors);
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const limit = await rateLimit(env, ip, 60, "img");
      if (!limit.ok) return json({ error: "Слишком много картинок. Подождите немного." }, 429, cors);
      return handleImage(request, env, cors);
    }

    if (url.pathname === "/api/chat/stream" || url.pathname === "/api/chat-stream") {
      if (request.method !== "POST") return json({ error: "Метод не поддерживается" }, 405, cors);
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const limit = await rateLimit(env, ip, null, "chat");
      if (!limit.ok) {
        return json({ error: "Слишком много запросов. Попробуйте позже.", limit: limit.limit }, 429, cors);
      }
      return handleChatStream(request, env, cors);
    }

    if (url.pathname === "/api/chat" && request.method === "POST") {
      const ip = request.headers.get("CF-Connecting-IP") || "unknown";
      const limit = await rateLimit(env, ip, null, "chat");
      if (!limit.ok) {
        return json({ error: "Слишком много запросов. Попробуйте позже.", limit: limit.limit }, 429, cors);
      }
      const response = await handleChat(request, env, cors);
      if (limit.left !== null) response.headers.set("X-RateLimit-Left", String(limit.left));
      return response;
    }

    return json({ error: "Не найдено" }, 404, cors);
  }
};













