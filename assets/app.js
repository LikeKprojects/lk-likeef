(function () {
  "use strict";

  var PROFILE_KEY = "likeef-profile";
  var SESSION_KEY = "likeef-session";
  var MODEL_KEY = "likeef-model";

  var STOP = ("и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по только ее мне было вот от меня еще нет о из ему теперь когда даже ну вдруг ли если уже или ни быть был него до вас нибудь опять уж вам ведь там потом себя ничего ей может они тут где есть надо ней для мы тебя их чем была сам чтоб без будто чего раз тоже себе под будет ж тогда кто этот того потому этого какой совсем ним здесь этом один почти мой тем чтобы нее сейчас были куда зачем сказать всех никогда сегодня можно при наконец два об другой хоть после над больше тот через эти нас про всего них какая много разве три эту моя впрочем хорошо свою этой перед иногда лучше чуть том нельзя такой им более всегда конечно всю между это который также однако поэтому кроме очень даже чтобы них свой свои своя кого кому чему тем теми тех").split(/\s+/);

  var STOP_SET = {};
  STOP.forEach(function (w) { if (w) STOP_SET[w] = true; });

  var POS = ("хорош отличн прекрасн рад люблю нравится успех счаст благодар рекоменд удобн быстр качествен полезн довол приятн здоров выгодн надежн интересн красив сильн лучш улучш достиж победа помощь поддержк спас восторг идеальн эффективн прибыль рост перспектив комфорт свобод добр честн правд замечательн великолепн супер класс круто молодец thanks good great love best happy excellent amazing perfect").split(" ");
  var NEG = ("плох ужас отврат ненавиж зл проблем ошибк сбой провал неудач скандал обман мошен краж авар катастроф боль страдан болезн смерт войн убийств насили кризис убыт долг штраф суд тюрьм коррупц врань лож фальш агресс конфликт ссор разочаров груст печаль тревог страх паник стресс устал тяжел опасн риск угроз вред грязн слом брак дефект жалоб недовол раздраж злость hate bad terrible awful worst sad angry fail error problem crisis fraud scam").split(" ");

  var SUFFIXES = ["иями", "ями", "ами", "ого", "его", "ому", "ему", "ыми", "ими", "ая", "яя", "ое", "ее", "ые", "ие", "ой", "ей", "ую", "юю", "ах", "ях", "ов", "ев", "ий", "ый", "а", "я", "о", "е", "ы", "и", "у", "ю", "ь", "й"];

  /* ---------- утилиты ---------- */

  function $(id) { return document.getElementById(id); }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function tokenize(text) {
    var m = (text || "").toLowerCase().match(/[а-яёa-z0-9-]{3,}/g);
    return m || [];
  }

  function stem(word) {
    if (word.length <= 4) return word;
    for (var i = 0; i < SUFFIXES.length; i++) {
      var s = SUFFIXES[i];
      if (word.length - s.length >= 4 && word.slice(-s.length) === s) return word.slice(0, -s.length);
    }
    return word;
  }

  function splitSentences(text) {
    var clean = (text || "").replace(/\s+/g, " ").trim();
    if (!clean) return [];
    var parts = clean.split(/(?<=[.!?…])\s+/);
    return parts.map(function (s) { return s.trim(); }).filter(function (s) { return s.length > 0; });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function toHex(buffer) {
    var bytes = new Uint8Array(buffer), out = "";
    for (var i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
    return out;
  }

  function sha256(text) {
    if (!window.crypto || !window.crypto.subtle) return Promise.resolve(null);
    var data = new TextEncoder().encode(text);
    return window.crypto.subtle.digest("SHA-256", data).then(toHex);
  }

  function randomSalt() {
    var a = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(a);
    else for (var i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    return toHex(a.buffer);
  }

  /* ---------- профиль ---------- */

  var authScreen = $("auth-screen");
  var appScreen = $("app");
  var authForm = $("auth-form");
  var authError = $("auth-error");
  var authTitle = $("auth-title");
  var authSubmit = $("auth-submit");
  var nameField = $("name-field");
  var agreeRow = $("agree-row");
  var authMode = "register";

  function readProfile() {
    try { return JSON.parse(localStorage.getItem(PROFILE_KEY) || "null"); }
    catch (e) { return null; }
  }

  function writeProfile(p) {
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); } catch (e) { /* приватный режим */ }
  }

  function hasSession() {
    try { return localStorage.getItem(SESSION_KEY) === "1"; } catch (e) { return false; }
  }

  function setSession(on) {
    try {
      if (on) localStorage.setItem(SESSION_KEY, "1");
      else localStorage.removeItem(SESSION_KEY);
    } catch (e) { /* игнорируем */ }
  }

  function setAuthMode(mode) {
    authMode = mode;
    var tabs = document.querySelectorAll(".auth-tab");
    Array.prototype.forEach.call(tabs, function (t) {
      t.classList.toggle("is-active", t.getAttribute("data-auth") === mode);
    });
    nameField.hidden = mode === "login";
    agreeRow.hidden = mode === "login";
    authTitle.textContent = mode === "register" ? "Создайте профиль" : "Вход в LikeEF";
    authSubmit.textContent = mode === "register" ? "Создать профиль" : "Войти";
    authError.textContent = "";
  }

  Array.prototype.forEach.call(document.querySelectorAll(".auth-tab"), function (tab) {
    tab.addEventListener("click", function () { setAuthMode(tab.getAttribute("data-auth")); });
  });

  function showApp(profile) {
    authScreen.hidden = true;
    appScreen.hidden = false;
    $("user-name").textContent = profile.name || "Пользователь";
    $("user-avatar").textContent = (profile.name || "?").trim().charAt(0).toUpperCase();
    var source = $("source");
    if (source) source.focus();
  }

  function showAuth() {
    appScreen.hidden = true;
    authScreen.hidden = false;
    var p = readProfile();
    setAuthMode(p ? "login" : "register");
    var del = $("delete-profile");
    if (p && !del) {
      del = el("button", "link-btn", "Удалить профиль с этого устройства");
      del.id = "delete-profile";
      del.type = "button";
      del.style.display = "block";
      del.style.margin = "12px auto 0";
      del.style.color = "#9d97b8";
      del.style.background = "none";
      del.style.border = "0";
      del.style.cursor = "pointer";
      del.addEventListener("click", function () {
        if (!confirm("Удалить профиль, настройки модели и выйти? Действие необратимо.")) return;
        try {
          localStorage.removeItem(PROFILE_KEY);
          localStorage.removeItem(SESSION_KEY);
          localStorage.removeItem(MODEL_KEY);
        } catch (e) { /* игнорируем */ }
        del.remove();
        setAuthMode("register");
      });
      authForm.appendChild(del);
    }
    if (!p && del) del.remove();
  }

  if (authForm) {
    authForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var name = ($("auth-name").value || "").trim();
      var email = ($("auth-email").value || "").trim();
      var pass = $("auth-pass").value || "";
      var agree = $("auth-agree").checked;
      authError.textContent = "";

      var profile = readProfile();

      if (authMode === "register") {
        if (profile) { authError.textContent = "Профиль уже создан на этом устройстве — войдите или удалите его."; return; }
        if (name.length < 2) { authError.textContent = "Имя должно быть не короче 2 символов."; return; }
        if (pass.length < 6) { authError.textContent = "Пароль должен быть не короче 6 символов."; return; }
        if (!agree) { authError.textContent = "Подтвердите, что понимаете: профиль локальный."; return; }

        var salt = randomSalt();
        sha256(salt + ":" + pass).then(function (hash) {
          if (!hash) { authError.textContent = "Браузер не поддерживает криптографию — нужен HTTPS или localhost."; return; }
          var p = { name: name, email: email, salt: salt, hash: hash, created: new Date().toISOString() };
          writeProfile(p);
          setSession(true);
          showApp(p);
        });
      } else {
        if (!profile) { authError.textContent = "Профиль не найден. Сначала зарегистрируйтесь."; return; }
        if (!pass) { authError.textContent = "Введите пароль."; return; }
        sha256(profile.salt + ":" + pass).then(function (hash) {
          if (hash !== profile.hash) { authError.textContent = "Неверный пароль."; return; }
          setSession(true);
          showApp(profile);
        });
      }
    });
  }

  var logoutBtn = $("logout");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", function () {
      setSession(false);
      $("source").value = "";
      updateCounter();
      resetResult();
      showAuth();
    });
  }

  var existing = readProfile();
  if (existing && hasSession()) showApp(existing);
  else showAuth();

  /* ---------- инструменты ---------- */

  var TOOL_HINTS = {
    summary: "Сжатый пересказ: выбираются самые «весомые» предложения исходного текста.",
    keywords: "Слова и термины, которые чаще всего встречаются в тексте без учёта служебных слов.",
    sentiment: "Грубая оценка тональности по словарю: сколько в тексте положительных и отрицательных слов.",
    qa: "Поиск ответа в тексте: выбираются предложения, наиболее близкие по словам к вашему вопросу.",
    format: "Приведение текста в порядок: лишние пробелы, пустые строки, тире и кавычки.",
    chat: "Чат через сервер LikeEF: ключ модели хранится на сервере, браузер его не видит.",
    model: "Запрос к внешней модели по вашему ключу. Текст уйдёт провайдеру, которого вы укажете."
  };

  var TOOL_TITLES = {
    summary: "Краткое содержание",
    keywords: "Ключевые слова",
    sentiment: "Тональность",
    qa: "Ответ по тексту",
    format: "Форматирование",
    chat: "Чат с LikeEF",
    model: "Ответ модели"
  };

  var currentTool = "summary";
  var sourceEl = $("source");
  var counter = $("counter");
  var resultBody = $("result-body");
  var resultEmpty = $("result-empty");
  var resultTitle = $("result-title");
  var resultMeta = $("result-meta");
  var qaBox = $("qa-box");
  var modelBox = $("model-box");
  var chatBox = $("chat-box");
  var chatStatus = $("chat-status");
  var toolHint = $("tool-hint");
  var runBtn = $("run");
  var apiStatus = $("api-status");

  function updateCounter() {
    var n = sourceEl.value.length;
    counter.textContent = n.toLocaleString("ru-RU") + " символов";
  }

  function switchTool(name) {
    currentTool = name;
    Array.prototype.forEach.call(document.querySelectorAll(".tool"), function (t) {
      t.classList.toggle("is-active", t.getAttribute("data-tool") === name);
    });
    qaBox.hidden = !(name === "qa" || name === "model");
    modelBox.hidden = name !== "model";
    chatBox.hidden = name !== "chat";
    if (runBtn) runBtn.hidden = name === "chat";
    resultTitle.textContent = TOOL_TITLES[name];
    toolHint.textContent = TOOL_HINTS[name];

    if (name === "model") {
      $("question-label").textContent = "Что спросить у модели";
      $("question").placeholder = "Например: перепиши этот текст короче и проще";
      runBtn.textContent = "Спросить модель";
      loadModelSettings();
    } else if (name === "chat") {
      loadChatSettings();
      renderChatIntro();
      if (chatInputEl) chatInputEl.focus();
    } else {
      $("question-label").textContent = "Ваш вопрос";
      $("question").placeholder = "О чём говорится в третьем абзаце?";
      runBtn.textContent = "Выполнить";
    }
  }

  Array.prototype.forEach.call(document.querySelectorAll(".tool"), function (tool) {
    tool.addEventListener("click", function () { switchTool(tool.getAttribute("data-tool")); });
  });

  if (sourceEl) sourceEl.addEventListener("input", updateCounter);

  function resetResult() {
    resultBody.hidden = true;
    resultBody.innerHTML = "";
    resultEmpty.hidden = false;
    resultMeta.textContent = "";
  }

  function showResult(nodes, meta) {
    resultEmpty.hidden = true;
    resultBody.hidden = false;
    resultBody.innerHTML = "";
    nodes.forEach(function (n) { resultBody.appendChild(n); });
    resultMeta.textContent = meta || "";
  }

  /* ---------- краткое содержание ---------- */

  function summarize(text) {
    var sentences = splitSentences(text);
    if (sentences.length < 2) return null;

    var freq = {};
    sentences.forEach(function (s) {
      tokenize(s).forEach(function (w) {
        if (STOP_SET[w]) return;
        freq[w] = (freq[w] || 0) + 1;
      });
    });

    var scored = sentences.map(function (s, i) {
      var words = tokenize(s).filter(function (w) { return !STOP_SET[w]; });
      if (!words.length) return { i: i, score: 0 };
      var sum = 0;
      words.forEach(function (w) { sum += freq[w] || 0; });
      var score = sum / Math.sqrt(words.length);
      if (s.length < 40) score *= 0.5;
      return { i: i, score: score };
    });

    var k = Math.max(2, Math.min(7, Math.round(sentences.length * 0.3)));
    var top = scored.slice().sort(function (a, b) { return b.score - a.score; }).slice(0, k);
    top.sort(function (a, b) { return a.i - b.i; });

    return {
      sentences: top.map(function (t) { return sentences[t.i]; }),
      total: sentences.length
    };
  }

  /* ---------- ключевые слова ---------- */

  function keywords(text) {
    var words = tokenize(text).filter(function (w) { return !STOP_SET[w] && w.length > 3; });
    if (!words.length) return null;

    var freq = {};
    words.forEach(function (w) { freq[w] = (freq[w] || 0) + 1; });

    var list = Object.keys(freq).map(function (w) {
      return { word: w, count: freq[w], weight: freq[w] * (1 + Math.min(w.length, 12) / 20) };
    }).sort(function (a, b) { return b.weight - a.weight; }).slice(0, 14);

    return { list: list, total: words.length };
  }

  /* ---------- тональность ---------- */

  function sentiment(text) {
    var words = tokenize(text);
    var pos = 0, neg = 0;
    var posWords = [], negWords = [];

    words.forEach(function (w) {
      var s = stem(w);
      if (POS.indexOf(s) !== -1) { pos++; if (posWords.indexOf(w) === -1) posWords.push(w); }
      else if (NEG.indexOf(s) !== -1) { neg++; if (negWords.indexOf(w) === -1) negWords.push(w); }
    });

    var total = pos + neg;
    var score = total ? (pos - neg) / total : 0;
    var label = "нейтральная";
    var kind = "neu";
    if (total === 0) { label = "нет явных оценок"; kind = "neu"; }
    else if (score > 0.2) { label = "скорее положительная"; kind = "pos"; }
    else if (score < -0.2) { label = "скорее отрицательная"; kind = "neg"; }

    var percent = total ? Math.round((pos / total) * 100) : 0;
    return { pos: pos, neg: neg, posWords: posWords, negWords: negWords, percent: percent, label: label, kind: kind, score: score };
  }

  /* ---------- вопрос по тексту ---------- */

  function buildIndex(sentences) {
    var df = {};
    var docs = sentences.map(function (s) {
      var tf = {};
      tokenize(s).forEach(function (w) {
        var k = stem(w);
        if (STOP_SET[w]) return;
        tf[k] = (tf[k] || 0) + 1;
      });
      Object.keys(tf).forEach(function (k) { df[k] = (df[k] || 0) + 1; });
      return tf;
    });

    var N = sentences.length;
    var idf = {};
    Object.keys(df).forEach(function (k) { idf[k] = Math.log(1 + N / df[k]); });

    var vecs = docs.map(function (tf) {
      var v = {}, norm = 0;
      Object.keys(tf).forEach(function (k) {
        var x = tf[k] * (idf[k] || 0);
        v[k] = x;
        norm += x * x;
      });
      norm = Math.sqrt(norm) || 1;
      Object.keys(v).forEach(function (k) { v[k] /= norm; });
      return v;
    });

    return { idf: idf, vecs: vecs };
  }

  function questionVector(question, index) {
    var tf = {};
    tokenize(question).forEach(function (w) {
      if (STOP_SET[w]) return;
      var k = stem(w);
      tf[k] = (tf[k] || 0) + 1;
    });
    var v = {}, norm = 0;
    Object.keys(tf).forEach(function (k) {
      var x = tf[k] * (index.idf[k] || 1);
      v[k] = x;
      norm += x * x;
    });
    norm = Math.sqrt(norm) || 1;
    Object.keys(v).forEach(function (k) { v[k] /= norm; });
    return v;
  }

  function cosine(a, b) {
    var sum = 0;
    var small = Object.keys(a).length <= Object.keys(b).length ? a : b;
    var other = small === a ? b : a;
    Object.keys(small).forEach(function (k) {
      if (other[k]) sum += small[k] * other[k];
    });
    return sum;
  }

  function answerQuestion(text, question) {
    var sentences = splitSentences(text);
    if (sentences.length < 1) return null;
    var index = buildIndex(sentences);
    var qv = questionVector(question, index);
    if (!Object.keys(qv).length) return { results: [], low: true };

    var scored = sentences.map(function (s, i) {
      return { i: i, s: s, score: cosine(qv, index.vecs[i]) };
    }).sort(function (a, b) { return b.score - a.score; });

    var best = scored.filter(function (x) { return x.score > 0.02; }).slice(0, 3);
    return { results: best, low: !best.length };
  }

  /* ---------- форматирование ---------- */

  function formatText(text) {
    var before = text.length;
    var spacesBefore = (text.match(/ {2,}/g) || []).length;

    var out = text.replace(/\r\n?/g, "\n");
    out = out.replace(/[ \t]+/g, " ");
    out = out.split("\n").map(function (l) { return l.trim(); }).join("\n");
    out = out.replace(/\n{3,}/g, "\n\n");
    out = out.replace(/ +([,.;:!?])/g, "$1");
    out = out.replace(/([,.;:!?])(?=[^\s\n])/g, "$1 ");
    out = out.replace(/ - /g, " — ");
    out = out.replace(/"([^"\n]{1,200})"/g, "«$1»");
    out = out.trim();

    return {
      text: out,
      before: before,
      after: out.length,
      spaces: spacesBefore
    };
  }

  /* ---------- внешняя модель ---------- */

  function readModelConfig() {
    try { return JSON.parse(localStorage.getItem(MODEL_KEY) || "{}"); }
    catch (e) { return {}; }
  }

  function saveModelConfig(cfg) {
    try { localStorage.setItem(MODEL_KEY, JSON.stringify(cfg)); } catch (e) { /* игнорируем */ }
  }

  function loadModelSettings() {
    var cfg = readModelConfig();
    if (cfg.key) $("api-key").value = cfg.key;
    if (cfg.base) $("api-base").value = cfg.base;
    if (cfg.model) $("api-model").value = cfg.model;
  }

  ["api-key", "api-base", "api-model"].forEach(function (id) {
    var field = $(id);
    if (!field) return;
    field.addEventListener("change", function () {
      saveModelConfig({
        key: $("api-key").value.trim(),
        base: $("api-base").value.trim() || "https://api.openai.com/v1",
        model: $("api-model").value.trim() || "gpt-4o-mini"
      });
      apiStatus.textContent = "Настройки сохранены в этом браузере.";
      apiStatus.className = "status-line status-line--ok";
    });
  });

  function askModel(question, context) {
    var cfg = {
      key: $("api-key").value.trim(),
      base: ($("api-base").value.trim() || "https://api.openai.com/v1").replace(/\/+$/, ""),
      model: $("api-model").value.trim() || "gpt-4o-mini"
    };

    if (!cfg.key) return Promise.reject(new Error("Не указан API-ключ."));
    saveModelConfig(cfg);

    var messages = [
      { role: "system", content: "Ты — LikeEF, помощник по работе с текстом. Отвечай кратко и по делу, на русском языке. Если данных не хватает, скажи об этом прямо." },
      { role: "user", content: (context ? "Текст:\n" + context + "\n\n" : "") + "Запрос: " + question }
    ];

    return fetch(cfg.base + "/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": "Bearer " + cfg.key
      },
      body: JSON.stringify({ model: cfg.model, messages: messages, temperature: 0.3 })
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (t) {
          throw new Error("Провайдер ответил ошибкой " + res.status + ". " + t.slice(0, 200));
        });
      }
      return res.json();
    }).then(function (data) {
      var content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!content) throw new Error("Провайдер вернул пустой ответ.");
      return content;
    }).catch(function (err) {
      if (err instanceof TypeError) {
        throw new Error("Запрос заблокирован браузером (CORS) или нет сети. Провайдер не разрешает вызовы из браузера — нужен прокси или другой провайдер.");
      }
      throw err;
    });
  }

  /* ---------- выполнение ---------- */

  function requireText() {
    var text = sourceEl.value.trim();
    if (!text) {
      showResult([el("p", "result-text", "Сначала вставьте текст в левое поле.")], "");
      return null;
    }
    return text;
  }

  function runSummary() {
    var text = requireText();
    if (!text) return;
    var r = summarize(text);
    if (!r) {
      showResult([el("p", "result-text", "Текст слишком короткий: нужно хотя бы два предложения.")], "");
      return;
    }
    var nodes = [el("p", "result-title", "Кратко")];
    r.sentences.forEach(function (s) { nodes.push(el("p", "result-text", s)); });
    nodes.push(el("p", "hint", "Выбрано " + r.sentences.length + " из " + r.total + " предложений. Пересказ составлен из исходных фраз, а не переписан."));
    showResult(nodes, r.sentences.length + " из " + r.total);
  }

  function runKeywords() {
    var text = requireText();
    if (!text) return;
    var r = keywords(text);
    if (!r) {
      showResult([el("p", "result-text", "Не удалось выделить слова: текст слишком короткий.")], "");
      return;
    }
    var chips = el("div", "chips");
    r.list.forEach(function (k) {
      var c = el("span", "chip", k.word + " · " + k.count);
      chips.appendChild(c);
    });
    var nodes = [el("p", "result-title", "Частотные слова"), chips];
    nodes.push(el("p", "hint", "Показаны " + r.list.length + " слов из " + r.total + " значимых. Служебные слова исключены."));
    showResult(nodes, r.list.length + " слов");
  }

  function runSentiment() {
    var text = requireText();
    if (!text) return;
    var r = sentiment(text);
    var meter = el("div", "meter");
    var fill = el("div", "meter__fill meter__fill--" + r.kind);
    fill.style.width = Math.max(4, Math.min(100, r.percent)) + "%";
    meter.appendChild(fill);

    var stats = el("div", "stat-row");
    stats.appendChild(el("span", null, "Положительных: " + r.pos));
    stats.appendChild(el("span", null, "Отрицательных: " + r.neg));
    stats.appendChild(el("span", null, "Оценка: " + r.label));

    var nodes = [el("p", "result-title", "Тональность"), meter, stats];

    if (r.posWords.length) {
      var posChips = el("div", "chips");
      r.posWords.slice(0, 8).forEach(function (w) { posChips.appendChild(el("span", "chip", "+ " + w)); });
      nodes.push(posChips);
    }
    if (r.negWords.length) {
      var negChips = el("div", "chips");
      r.negWords.slice(0, 8).forEach(function (w) { negChips.appendChild(el("span", "chip", "− " + w)); });
      nodes.push(negChips);
    }

    nodes.push(el("p", "hint", "Оценка словарная: она не понимает иронию, отрицания и контекст. Используйте как ориентир, а не как вывод."));
    showResult(nodes, r.label);
  }

  function runQa() {
    var text = requireText();
    if (!text) return;
    var q = ($("question").value || "").trim();
    if (!q) {
      showResult([el("p", "result-text", "Введите вопрос — ответ будет найден в тексте.")], "");
      return;
    }
    var r = answerQuestion(text, q);
    if (!r) {
      showResult([el("p", "result-text", "Текст пуст.")], "");
      return;
    }
    if (r.low) {
      showResult([
        el("p", "result-text", "В тексте не нашлось фраз, близких к вопросу."),
        el("p", "hint", "Попробуйте переформулировать вопрос словами из текста или проверьте, что нужный фрагмент вставлен полностью.")
      ], "нет совпадений");
      return;
    }

    var nodes = [el("p", "result-title", "Наиболее близкие фрагменты")];
    r.results.forEach(function (x) {
      var a = el("div", "answer");
      a.appendChild(document.createTextNode(x.s));
      a.appendChild(el("span", "answer__source", "Совпадение: " + Math.round(x.score * 100) + "% · предложение " + (x.i + 1)));
      nodes.push(a);
    });
    nodes.push(el("p", "hint", "Ответ собран из предложений текста, а не сгенерирован. Если вопрос требует вывода или счёта, результат может быть неверным."));
    showResult(nodes, r.results.length + " фрагм.");
  }

  function runFormat() {
    var text = sourceEl.value;
    if (!text.trim()) {
      showResult([el("p", "result-text", "Сначала вставьте текст в левое поле.")], "");
      return;
    }
    var r = formatText(text);
    var pre = el("p", "result-text", r.text);
    var nodes = [el("p", "result-title", "Очищенный текст"), pre];
    nodes.push(el("p", "hint", "Символов было " + r.before + ", стало " + r.after + ". Убрано групп лишних пробелов: " + r.spaces + "."));
    var copy = el("button", "btn btn--ghost", "Скопировать в поле");
    copy.type = "button";
    copy.addEventListener("click", function () {
      sourceEl.value = r.text;
      updateCounter();
    });
    nodes.push(copy);
    showResult(nodes, r.before + " → " + r.after);
  }

  function runModel() {
    var q = ($("question").value || "").trim();
    var context = sourceEl.value.trim();
    if (!q && !context) {
      showResult([el("p", "result-text", "Введите запрос или вставьте текст для контекста.")], "");
      return;
    }
    apiStatus.textContent = "Отправляю запрос…";
    apiStatus.className = "status-line";
    runBtn.disabled = true;

    askModel(q || "Перескажи текст и выдели главное.", context).then(function (answer) {
      apiStatus.textContent = "Ответ получен.";
      apiStatus.className = "status-line status-line--ok";
      showResult([el("p", "result-text", answer)], "модель");
    }).catch(function (err) {
      apiStatus.textContent = err.message;
      apiStatus.className = "status-line status-line--err";
      showResult([
        el("p", "result-text", "Не удалось получить ответ."),
        el("p", "hint", err.message)
      ], "ошибка");
    }).then(function () {
      runBtn.disabled = false;
    });
  }

  var CHAT_URL_KEY = "likeef-api-url";

  function loadChatSettings() {
    try {
      var saved = localStorage.getItem(CHAT_URL_KEY);
      if (saved && !$("api-url").value) $("api-url").value = saved;
    } catch (e) { /* игнорируем */ }
  }

  function saveChatUrl(url) {
    try { localStorage.setItem(CHAT_URL_KEY, url); } catch (e) { /* игнорируем */ }
  }

  function localAnswer(prompt, context) {
    var p = (prompt || "").toLowerCase();
    var text = (context || "").trim();

    if (/(кто ты|что ты умеешь|что можешь|чем поможешь|твои возможности|^помощь|^help)/.test(p)) {
      return "Я LikeEF. У меня два режима. Онлайн — когда сервер с моделью доступен: там свободный диалог. Локальный — прямо в браузере, без интернета: пересказ текста, ключевые слова, тональность, поиск ответа по тексту и чистка форматирования. Свободно болтать локальный режим не умеет: для этого нужна модель на сервере, а не правила в браузере.";
    }

    if (/(что такое likeef|как работает|про сервис|о сайте)/.test(p)) {
      return "LikeEF — помощник по тексту. Пять инструментов считают всё в браузере: текст никуда не уходит. Шестой, «Чат», отправляет запрос на сервер LikeEF, а тот — к языковой модели. Если модель недоступна, включается локальный режим: он честно отвечает только на те задачи, которые решает алгоритмами.";
    }

    if (text && /(перескаж|суммир|кратко|о чём|о чем|главн)/.test(p)) {
      var s = summarize(text);
      if (!s) return "Текст слишком короткий для пересказа — нужно хотя бы два предложения.";
      return "Кратко: " + s.sentences.join(" ") +
        "\n\nЭто отбор предложений по частоте слов из " + s.total + ", а не пересказ нейросети: смысл сохранён, но связки и выводы не добавляются.";
    }

    if (text && /(ключев|теги|термин)/.test(p)) {
      var k = keywords(text);
      if (!k) return "В тексте нет слов, из которых можно выделить ключевые.";
      return "Ключевые слова: " + k.list.slice(0, 8).map(function (x) {
        return x.word + " (" + x.count + ")";
      }).join(", ") + ".\n\nСчитано по частоте слов без словаря — служебные слова отброшены, смысл не учитывается.";
    }

    if (text && /(тон|настроени|эмоци|позитив|негатив)/.test(p)) {
      var t = sentiment(text);
      return "Тональность: " + t.label + ".\n\nПоложительных оценок: " + t.pos + ", отрицательных: " + t.neg +
        ". Это подсчёт по словарю эмоциональных слов, а не понимание смысла: сарказм и отрицания он не видит.";
    }

    if (/^(привет|здравствуй|хай|ку|добрый (день|вечер|утро))/.test(p)) {
      return "Привет. Сейчас отвечает локальный режим — без языковой модели. Вставьте текст и попросите пересказ, ключевые слова или тональность: это я посчитаю прямо здесь, в браузере.";
    }

    return "Сейчас отвечает локальный режим: языковая модель недоступна, и придумывать ответ за неё я не буду.\n\nЧто работает без модели: вставьте текст в левое поле и попросите «перескажи», «ключевые слова» или «тональность». Свободный диалог включится, когда сервер получит рабочий ключ к модели.";
  }

  var WIKI_API = "https://ru.wikipedia.org/w/api.php";

  function wikiLookup(query) {
    var q = (query || "").trim();
    if (!q) return Promise.reject(new Error("Введите тему или вопрос — по чему искать."));

    var searchUrl = WIKI_API + "?action=query&list=search&format=json&origin=*&srlimit=1&srsearch=" +
      encodeURIComponent(q);

    return fetch(searchUrl).then(function (r) {
      return r.json();
    }).then(function (data) {
      var hits = data && data.query && data.query.search;
      if (!hits || !hits.length) throw new Error("По запросу «" + q + "» в Википедии ничего не нашлось.");
      var page = hits[0];

      var extractUrl = WIKI_API + "?action=query&prop=extracts&exintro=1&explaintext=1&redirects=1&format=json&origin=*&titles=" +
        encodeURIComponent(page.title);

      return fetch(extractUrl).then(function (r) {
        return r.json();
      }).then(function (d) {
        var pages = d && d.query && d.query.pages;
        var first = pages ? pages[Object.keys(pages)[0]] : null;
        var text = first && first.extract ? first.extract.trim() : "";
        if (!text) text = (page.snippet || "").replace(/<[^>]+>/g, "");
        return {
          title: page.title,
          extract: text,
          url: "https://ru.wikipedia.org/?curid=" + page.pageid
        };
      });
    });
  }

  /* ---------- чат: лента, история, потоковый ответ ---------- */

  var chatLog = $("chat-log");
  var chatInputEl = $("chat-input");
  var chatSendBtn = $("chat-send");
  var chatResetBtn = $("chat-reset");
  var chatHistory = [];
  var chatBusy = false;

  function chatScroll() {
    if (chatLog) chatLog.scrollTop = chatLog.scrollHeight;
  }

  function addBubble(role, text, meta) {
    var b = el("div", "msg msg--" + (role === "user" ? "user" : "bot"), text || "");
    if (meta) {
      var m = el("span", "msg__meta");
      if (meta.url) {
        var a = el("a", null, meta.label || "источник");
        a.href = meta.url;
        a.target = "_blank";
        a.rel = "noopener";
        m.appendChild(a);
      } else {
        m.textContent = meta.label || "";
      }
      b.appendChild(m);
    }
    chatLog.appendChild(b);
    chatScroll();
    return b;
  }

  function renderChatIntro() {
    if (!chatLog || chatLog.children.length) return;
    addBubble("bot", "Привет. Я LikeEF. Спросите что угодно или вставьте текст слева — разберу его.\n\nЧерез сервер отвечает языковая модель. Если сервера нет, работают локальная справка и инструменты без модели.");
  }

  function clearChat() {
    chatHistory = [];
    if (chatLog) chatLog.innerHTML = "";
    chatStatus.textContent = "";
    chatStatus.className = "status-line";
    renderChatIntro();
  }

  function setChatBusy(on) {
    chatBusy = on;
    if (chatSendBtn) chatSendBtn.disabled = on;
    if (chatResetBtn) chatResetBtn.disabled = on;
    if (chatSendBtn) chatSendBtn.textContent = on ? "Отвечаю…" : "Отправить";
  }

  function greetingReply(text) {
    var t = (text || "").trim().toLowerCase();
    if (t.length > 40) return null;
    if (!/^(привет|здравствуйте?|здарова|хай|ку|добрый (день|вечер)|доброе утро)(\s|[!,.?]|$)/.test(t)) return null;
    return "Привет. Я LikeEF — помощник по тексту. Могу разобрать текст из левого поля или ответить на вопрос. Спросите, например, «что ты умеешь».";
  }

  var KB_STOP = {
    "что": 1, "как": 1, "кто": 1, "куда": 1, "где": 1, "когда": 1, "почему": 1, "зачем": 1,
    "сколько": 1, "такое": 1, "такой": 1, "такая": 1, "ли": 1, "ты": 1, "вы": 1, "мне": 1,
    "мои": 1, "твой": 1, "ваш": 1, "про": 1, "для": 1, "это": 1, "можно": 1, "нужно": 1
  };

  function kbReply(text) {
    var kb = window.LIKEVIR_EF_KB;
    if (!kb || !kb.length) return null;

    var norm = (text || "").trim().toLowerCase().replace(/[?!.,;:]+$/g, "");
    var exact = kb.filter(function (item) { return item.q === norm; })[0];
    if (exact) return exact.a;

    var words = tokenize(text).filter(function (w) { return w.length >= 3 && !KB_STOP[w]; });
    if (!words.length) return null;

    var stems = words.map(function (w) {
      return w.length > 6 ? w.slice(0, w.length - 2) : w;
    });

    var best = null, bestScore = 0, bestStrong = false;
    kb.forEach(function (item) {
      var hay = (item.q + " " + (item.k || "")).toLowerCase();
      var score = 0, strong = false;
      stems.forEach(function (s) {
        if (hay.indexOf(s) !== -1) {
          score++;
          if (s.length >= 5) strong = true;
        }
      });
      if (score > bestScore) { bestScore = score; best = item; bestStrong = strong; }
    });

    if (best && (bestScore >= 2 || (bestScore >= 1 && bestStrong))) return best.a;
    return null;
  }

  function postChat(base, payload) {
    return fetch(base + "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().then(function (data) {
        return { ok: res.ok, status: res.status, data: data, left: res.headers.get("X-RateLimit-Left") };
      });
    });
  }

  function streamChat(base, payload, onDelta) {
    return fetch(base + "/api/chat-stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(function (res) {
      if (!res.ok || !res.body) throw new Error("нет потока: " + res.status);

      var sourceTitle = res.headers.get("X-Source-Title");
      var sourceUrl = res.headers.get("X-Source-Url");
      var source = sourceTitle && sourceUrl
        ? { title: decodeURIComponent(sourceTitle), url: sourceUrl }
        : null;

      var reader = res.body.getReader();
      var decoder = new TextDecoder();
      var full = "";

      function pump() {
        return reader.read().then(function (r) {
          if (r.done) return { text: full, source: source };
          var chunk = decoder.decode(r.value, { stream: true });
          if (chunk) {
            full += chunk;
            onDelta(chunk, full);
          }
          return pump();
        });
      }

      return pump();
    });
  }

  function finishChat(text, provider, source) {
    chatHistory.push({ role: "assistant", content: text });
    var last = chatLog.lastElementChild;
    if (last && source && source.url && !last.querySelector(".msg__meta")) {
      var m = el("span", "msg__meta");
      var a = el("a", null, source.title || "источник");
      a.href = source.url;
      a.target = "_blank";
      a.rel = "noopener";
      m.appendChild(a);
      last.appendChild(m);
    }
    chatStatus.textContent = "Ответ получен · " + (provider || "модель");
    chatStatus.className = "status-line status-line--ok";
    chatScroll();
  }

  function sendChat(text) {
    if (chatBusy) return;

    var base = ($("api-url").value || "").trim().replace(/\/+$/, "");
    var msg = (text || "").trim();
    var context = sourceEl.value.trim();

    if (!base) {
      chatStatus.textContent = "Укажите адрес сервера LikeEF в настройках под полем ввода.";
      chatStatus.className = "status-line status-line--err";
      return;
    }
    if (!msg && !context) {
      chatStatus.textContent = "Введите сообщение или вставьте текст слева.";
      chatStatus.className = "status-line status-line--err";
      return;
    }

    saveChatUrl(base);

    var prompt = msg || "Перескажи текст и выдели главное.";
    addBubble("user", prompt);
    chatHistory.push({ role: "user", content: prompt });
    if (chatInputEl) chatInputEl.value = "";

    var local = greetingReply(prompt) || kbReply(prompt);
    if (local) {
      var lb = addBubble("bot", local, { label: "справка LikeEF" });
      lb.classList.add("msg--local");
      chatHistory.push({ role: "assistant", content: local });
      chatStatus.textContent = "Ответ из справки — без модели и без сети.";
      chatStatus.className = "status-line status-line--ok";
      return;
    }

    var bubble = el("div", "msg msg--bot msg--typing", "Думаю…");
    chatLog.appendChild(bubble);
    chatScroll();

    var payload = {
      prompt: prompt,
      context: context,
      history: chatHistory.slice(-9, -1)
    };

    setChatBusy(true);
    chatStatus.textContent = "Думаю…";
    chatStatus.className = "status-line";

    streamChat(base, payload, function (chunk, full) {
      bubble.classList.remove("msg--typing");
      bubble.textContent = full;
      chatScroll();
    }).then(function (res) {
      var text = res && res.text ? res.text : "";
      if (!text.trim()) throw new Error("пустой поток");
      finishChat(text, "модель", res.source);
    }).catch(function () {
      return postChat(base, payload).then(function (r) {
        if (!r.ok) {
          var m = r.data && r.data.error ? r.data.error : "Ошибка " + r.status;
          if (r.status === 429) m = "Слишком много запросов. Подождите немного.";
          throw new Error(m);
        }
        bubble.classList.remove("msg--typing");
        bubble.textContent = r.data.answer;
        finishChat(r.data.answer, r.data.provider, r.data.source);
      });
    }).catch(function (err) {
      if (bubble.parentNode) bubble.parentNode.removeChild(bubble);
      var reason = err instanceof TypeError
        ? "Сервер недоступен: проверьте адрес в настройках."
        : err.message;

      var fallback = localAnswer(prompt, context);
      var fb = addBubble("bot", fallback, { label: "локальный режим" });
      fb.classList.add("msg--local");
      chatHistory.push({ role: "assistant", content: fallback });

      chatStatus.textContent = reason;
      chatStatus.className = "status-line status-line--err";
    }).then(function () {
      setChatBusy(false);
    });
  }

  function runWiki() {
    var q = (chatInputEl && chatInputEl.value || "").trim();
    if (!q) {
      chatStatus.textContent = "Введите тему в поле сообщения — например, «фотосинтез».";
      chatStatus.className = "status-line status-line--err";
      return;
    }

    var btn = $("wiki-btn");
    chatStatus.textContent = "Ищу в Википедии…";
    chatStatus.className = "status-line";
    if (btn) btn.disabled = true;

    addBubble("user", "Википедия: " + q);

    wikiLookup(q).then(function (res) {
      chatStatus.textContent = "Найдено: " + res.title;
      chatStatus.className = "status-line status-line--ok";

      var body = res.extract.length > 1200 ? res.extract.slice(0, 1200) + "…" : res.extract;
      addBubble("bot", body, { label: "Википедия · " + res.title, url: res.url });
      chatHistory.push({ role: "assistant", content: res.extract.slice(0, 1200) });
      if (chatInputEl) chatInputEl.value = "";
    }).catch(function (err) {
      chatStatus.textContent = err.message;
      chatStatus.className = "status-line status-line--err";
    }).then(function () {
      if (btn) btn.disabled = false;
    });
  }

  if (chatSendBtn) {
    chatSendBtn.addEventListener("click", function () {
      sendChat(chatInputEl ? chatInputEl.value : "");
    });
  }

  if (chatInputEl) {
    chatInputEl.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        sendChat(chatInputEl.value);
      }
    });
  }

  if (chatResetBtn) {
    chatResetBtn.addEventListener("click", clearChat);
  }

  renderChatIntro();

  var wikiBtn = $("wiki-btn");
  if (wikiBtn) {
    wikiBtn.addEventListener("click", runWiki);
  }

  if (runBtn) {
    runBtn.addEventListener("click", function () {
      if (currentTool === "summary") runSummary();
      else if (currentTool === "keywords") runKeywords();
      else if (currentTool === "sentiment") runSentiment();
      else if (currentTool === "qa") runQa();
      else if (currentTool === "format") runFormat();
      else if (currentTool === "chat") sendChat(chatInputEl ? chatInputEl.value : "");
      else if (currentTool === "model") runModel();
    });
  }

  var clearBtn = $("clear");
  if (clearBtn) {
    clearBtn.addEventListener("click", function () {
      sourceEl.value = "";
      var q = $("question");
      if (q) q.value = "";
      updateCounter();
      resetResult();
    });
  }

  var EXAMPLE = "Команда поддержки LikeEF запустила новую версию помощника. Обновление добавляет суммаризацию длинных писем и поиск ответа по вложенным документам.\n\n" +
    "По словам разработчиков, обработка по-прежнему проходит прямо в браузере: текст не отправляется на серверы. Это удобно для компаний, которые не хотят передавать переписку третьим лицам.\n\n" +
    "Пользователи встретили обновление спокойно. Часть из них отметила, что качество пересказа выросло, но жаловалась на редкие ошибки в коротких текстах.\n\n" +
    "В следующем квартале команда обещает добавить поддержку таблиц и возможность подключать собственные модели. Планы пока не подтверждены сроками.";

  var exampleBtn = $("example");
  if (exampleBtn) {
    exampleBtn.addEventListener("click", function () {
      sourceEl.value = EXAMPLE;
      updateCounter();
      resetResult();
      sourceEl.focus();
    });
  }

  updateCounter();
  switchTool("summary");
})();
