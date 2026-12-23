(function () {
  "use strict";

  var FALLBACK_API = "https://likeef-api.likeef.workers.dev";
  var BUILDER_DEFAULT = window.LIKEEF_HOST || "http://127.0.0.1:57321";
  var BUILDER_DOWNLOAD = "https://github.com/LikeKprojects/lk-desktop/releases/latest";
  var CLOUD_HOME = "https://likekprojects.github.io/LikeMIG/";
  var LS_CHATS = "likeef.chats.v2";
  var LS_SET = "likeef.settings.v2";
  var MAX_CONTEXT = 20;

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var el = function (tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  var settings = loadSettings();
  var chats = loadChats();
  var activeId = chats.length ? chats[0].id : null;
  var mode = "chat";
  var busy = false;
  var controller = null;
  var artifact = { code: "", name: "артефакт", tab: "preview" };
  var pendingImage = null;
  var pendingFile = null;
  var chatFilter = "";

  var els = {
    thread: $("#thread"),
    welcome: $("#welcome"),
    chats: $("#chats"),
    input: $("#input"),
    send: $("#send"),
    stop: $("#stop"),
    modes: $("#modes"),
    title: $("#chat-title"),
    conn: $("#conn"),
    connText: $("#conn-text"),
    under: $("#under"),
    artifact: $("#artifact"),
    artifactBody: $("#artifact-body"),
    artifactTitle: $("#artifact-title"),
    artifactTabs: $("#artifact-tabs"),
    sidebar: $("#sidebar"),
    lang: $("#lang"),
    composerTop: $("#composer-top"),
    advToggle: $("#adv-toggle"),
    autoToggle: $("#auto-toggle"),
    attachBtn: $("#attach-btn"),
    attachInput: $("#attach-input"),
    attachPreview: $("#attach-preview"),
    modelBadge: $("#model-badge"),
    allowAll: $("#allow-all")
  };

  /* ---------- хранилище ---------- */

  function loadSettings() {
    try {
      var raw = JSON.parse(localStorage.getItem(LS_SET) || "{}");
      var voice = raw.voice || "auto";
      if (/^ru_RU-irina-/i.test(voice)) voice = "silero-baya";
      else if (/^ru_RU-(dmitri|denis|ruslan)-/i.test(voice)) voice = "silero-aidar";
      return {
        apiUrl: raw.apiUrl || FALLBACK_API, builderUrl: raw.builderUrl || BUILDER_DEFAULT, lang: raw.lang || "auto",
        advanced: !!raw.advanced, autonomy: raw.autonomy !== false, voice: voice,
        memory: String(raw.memory || ""), web: raw.web !== false, cloudPanel: String(raw.cloudPanel || ""),
        model: String(raw.model || "auto"), agentToken: String(raw.agentToken || ""), useCloudAgent: !!raw.useCloudAgent
      };
    } catch (e) {
      return { apiUrl: FALLBACK_API, builderUrl: BUILDER_DEFAULT, lang: "auto", advanced: false, autonomy: true, voice: "auto", memory: "", web: true, cloudPanel: "", model: "auto", agentToken: "", useCloudAgent: false };
    }
  }

  function saveSettings() {
    try { localStorage.setItem(LS_SET, JSON.stringify(settings)); } catch (e) {}
  }

  function loadChats() {
    try {
      var raw = JSON.parse(localStorage.getItem(LS_CHATS) || "[]");
      return Array.isArray(raw) ? raw : [];
    } catch (e) {
      return [];
    }
  }

  function serialize() {
    return chats.map(function (c) {
      return {
        id: c.id,
        title: c.title,
        createdAt: c.createdAt,
        pinned: !!c.pinned,
        messages: c.messages.map(function (m) {
          var copy = { role: m.role, content: m.content };
          if (m.role === "tool") { copy.tname = m.tname || ""; return copy; }
          if (m.error) copy.error = m.error;
          if (m.image) copy.image = { prompt: m.image.prompt, data: m.image.data, seed: m.image.seed };
          if (m.video) copy.video = { name: m.video.name, scenes: m.video.scenes };
          if (m.audio) copy.audio = { name: m.audio.name, title: m.audio.title || "", text: m.audio.text || "", lyrics: m.audio.lyrics || [] };
          if (m.build && m.build.state === "done") copy.build = { state: "done", name: m.build.name, size: m.build.size };
          return copy;
        })
      };
    });
  }

  function saveChats() {
    try {
      localStorage.setItem(LS_CHATS, JSON.stringify(serialize()));
    } catch (e) {
      try {
        var slim = serialize().map(function (c) {
          return {
            id: c.id, title: c.title, createdAt: c.createdAt,
            messages: c.messages.map(function (m) {
              if (m.image) return { role: m.role, content: m.content, image: { prompt: m.image.prompt } };
              return m;
            })
          };
        });
        localStorage.setItem(LS_CHATS, JSON.stringify(slim));
      } catch (e2) {}
    }
  }

  /* ---------- базовое ---------- */

  function api() {
    return String(settings.apiUrl || FALLBACK_API).replace(/\/+$/, "");
  }

  function builderUrl() {
    var u = settings.useCloudAgent && settings.cloudPanel ? settings.cloudPanel : (settings.builderUrl || BUILDER_DEFAULT);
    return String(u).replace(/\/+$/, "");
  }

  function fetchBuilder(path, opts, timeout) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, timeout || 8000);
    var o = Object.assign({}, opts || {});
    o.headers = Object.assign({}, o.headers || {});
    if (settings.agentToken) o.headers["Authorization"] = "Bearer " + settings.agentToken;
    o.signal = ctrl.signal;
    return fetch(builderUrl() + path, o).finally(function () { clearTimeout(timer); });
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function readWithTimeout(reader, ms) {
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () { reject(new Error("Сервер долго не отвечает — попробуйте ещё раз.")); }, ms);
      reader.read().then(function (r) { clearTimeout(timer); resolve(r); }, function (e) { clearTimeout(timer); reject(e); });
    });
  }

  async function fetchRetry(url, opts, tries) {
    tries = tries || 2;
    var lastErr = null;
    for (var i = 0; i < tries; i++) {
      try {
        return await fetch(url, opts);
      } catch (e) {
        if (e && e.name === "AbortError") throw e;
        lastErr = e;
        if (i < tries - 1) await new Promise(function (r) { setTimeout(r, 900); });
      }
    }
    throw lastErr;
  }

  function getChat() {
    for (var i = 0; i < chats.length; i++) if (chats[i].id === activeId) return chats[i];
    return null;
  }

  function ensureChat() {
    var chat = getChat();
    if (chat) return chat;
    chat = { id: uid(), title: "Новый чат", createdAt: Date.now(), messages: [] };
    chats.unshift(chat);
    activeId = chat.id;
    renderChatList();
    return chat;
  }

  function setWelcome(show) {
    els.welcome.hidden = !show;
  }

  function scrollToBottom(force) {
    var t = els.thread;
    var near = t.scrollHeight - t.scrollTop - t.clientHeight < 160;
    if (force || near) t.scrollTop = t.scrollHeight;
  }

  function formatElapsed(ms) {
    var sec = Math.max(0, Number(ms || 0)) / 1000;
    return (sec >= 10 ? String(Math.round(sec)) : sec.toFixed(1).replace(".", ",")) + " с";
  }

  /* ---------- markdown ---------- */

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function guessFileName(lang, code) {
    var lines = String(code || "").split("\n");
    var first = "";
    for (var li = 0; li < lines.length; li++) { if (lines[li].trim()) { first = lines[li].trim(); break; } }
    var m = first.match(/^(?:\/\/|#|<!--|\/\*|--|::|'|REM\s|rem\s)\s*([\w.\- ]+\.[A-Za-z0-9]{1,5})/);
    if (m) return m[1].trim();
    m = String(code || "").match(/\bfile(?:name)?\s*[:=]\s*([\w.\-]+\.[A-Za-z0-9]{1,5})/i);
    if (m) return m[1];
    var map = {
      html: "html", svg: "svg", css: "css", js: "js", javascript: "js", ts: "ts", typescript: "ts",
      python: "py", py: "py", json: "json", csv: "csv", md: "md", markdown: "md", txt: "txt",
      bash: "sh", sh: "sh", sql: "sql", xml: "xml", yaml: "yml", yml: "yml", php: "php", java: "java", c: "c", cpp: "cpp", csharp: "cs"
    };
    return "likeef." + (map[lang] || "txt");
  }

  function codeBlock(b) {
    var name = guessFileName(b.lang, b.code);
    var ext = name.split(".").pop().toLowerCase();
    var box = el("div", "code");
    var head = el("div", "code__head");
    head.appendChild(el("span", "code__name", name));

    var copy = el("button", null, "Копировать");
    copy.type = "button";
    copy.addEventListener("click", function () { copyText(b.code, copy); });

    var dl = el("button", null, "Скачать");
    dl.type = "button";
    dl.addEventListener("click", function () {
      download(new Blob([b.code], { type: "text/plain;charset=utf-8" }), name);
    });

    head.appendChild(copy);
    head.appendChild(dl);

    if (ext === "html" || ext === "htm" || ext === "svg") {
      var run = el("button", "code__run", "Запустить");
      run.type = "button";
      run.addEventListener("click", function () { openArtifact(b.code, name); });
      head.appendChild(run);
    }

    var pre = el("pre");
    var code = el("code", null, b.code);
    pre.appendChild(code);
    box.appendChild(head);
    box.appendChild(pre);
    return box;
  }

  function renderMarkdownInto(container, src) {
    var blocks = [];
    var text = String(src || "").replace(/```([^\n`]*)\n([\s\S]*?)(?:```|$)/g, function (m, lang, code) {
      blocks.push({ lang: String(lang || "").trim().toLowerCase(), code: code.replace(/\s+$/, "") });
      return "\n@@B" + (blocks.length - 1) + "@@\n";
    });

    var html = escapeHtml(text);

    html = html
      .replace(/^#### (.+)$/gm, "<h4>$1</h4>")
      .replace(/^### (.+)$/gm, "<h3>$1</h3>")
      .replace(/^## (.+)$/gm, "<h2>$1</h2>")
      .replace(/^# (.+)$/gm, "<h2>$1</h2>")
      .replace(/^---$/gm, "<hr>");

    html = html
      .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>")
      .replace(/`([^`\n]+)`/g, "<code>$1</code>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

    html = html.replace(/(?:^|\n)((?:[-*•]\s+.+(?:\n|$))+)/g, function (m, body) {
      var items = body.trim().split(/\n/).map(function (l) {
        return "<li>" + l.replace(/^[-*•]\s+/, "") + "</li>";
      }).join("");
      return "\n<ul>" + items + "</ul>\n";
    });

    html = html.replace(/(?:^|\n)((?:\d+\.\s+.+(?:\n|$))+)/g, function (m, body) {
      var items = body.trim().split(/\n/).map(function (l) {
        return "<li>" + l.replace(/^\d+\.\s+/, "") + "</li>";
      }).join("");
      return "\n<ol>" + items + "</ol>\n";
    });

    html = html.replace(/(?:^|\n)(\|[^\n]+\|\s*\n\|[\s:|-]+\|\s*\n(?:\|[^\n]+\|\s*(?:\n|$))+)/g, function (m, body) {
      var rows = body.trim().split("\n").filter(function (r) { return r.trim(); });
      if (rows.length < 3) return m;
      function cells(line) { return line.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map(function (c) { return c.trim(); }); }
      var head = cells(rows[0]);
      var tbl = '<div class="tbl-wrap"><table><thead><tr>' + head.map(function (h) { return "<th>" + h + "</th>"; }).join("") + "</tr></thead><tbody>";
      for (var ri = 2; ri < rows.length; ri++) {
        var cs = cells(rows[ri]);
        tbl += "<tr>" + cs.map(function (c) { return "<td>" + c + "</td>"; }).join("") + "</tr>";
      }
      return "\n\n" + tbl + "</tbody></table></div>\n\n";
    });
    var parts = html.split(/\n{2,}/);
    var out = parts.map(function (p) {
      p = p.trim();
      if (!p) return "";
      if (/^<(h\d|ul|ol|hr|pre|div)/.test(p)) return p;
      if (/^@@B\d+@@$/.test(p)) return p;
      return "<p>" + p.replace(/\n/g, "<br>") + "</p>";
    }).join("");

    out = out.replace(/@@B(\d+)@@/g, function (m, i) {
      return '<div class="code-slot" data-b="' + i + '"></div>';
    });

    container.innerHTML = out;

    Array.prototype.forEach.call(container.querySelectorAll(".code-slot"), function (slot) {
      var b = blocks[+slot.getAttribute("data-b")];
      if (!b) { slot.remove(); return; }
      slot.replaceWith(codeBlock(b));
    });
  }

  /* ---------- сообщения ---------- */

  function pushMessage(chat, msg) {
    chat.messages.push(msg);
    if (chat.title === "Новый чат" && msg.role === "user") {
      chat.title = String(msg.content).replace(/\s+/g, " ").slice(0, 46) || "Новый чат";
      renderChatList();
      els.title.textContent = chat.title;
    }
    saveChats();
    return chat.messages.length - 1;
  }

  function messageNode(msg, index) {
    if (msg.role === "tool") {
      var tbox = el("div", "tool-msg");
      tbox.setAttribute("data-index", String(index));
      var okTool = true;
      try { okTool = JSON.parse(msg.content).ok !== false; } catch (e) {}
      tbox.appendChild(el("div", "tool-msg__head", (msg.tname || "инструмент") + (okTool ? " · выполнено" : " · ошибка")));
      var tpre = el("pre", "tool-msg__body", String(msg.content || "").slice(0, 1200));
      tbox.appendChild(tpre);
      return tbox;
    }

    var wrap = el("div", "msg msg--" + (msg.role === "user" ? "user" : "ai"));
    wrap.setAttribute("data-index", String(index));

    var bubble = el("div", "msg__bubble");
    wrap.appendChild(bubble);

    if (msg.role === "user") {
      if (msg.userImage) {
        var uimg = document.createElement("img");
        uimg.className = "msg__userimg";
        uimg.src = msg.userImage;
        uimg.alt = "изображение";
        bubble.appendChild(uimg);
      }
      if (msg.content) bubble.appendChild(document.createTextNode(msg.content));
      return wrap;
    }

    if (msg.pending) {
      var st = el("div", "msg__status");
      st.appendChild(el("span", "spinner"));
      st.appendChild(el("span", "status-text", msg.status || "Думаю"));
      bubble.appendChild(st);
      return wrap;
    }

    if (msg.role !== "user" && !msg.error && !msg.pending && msg.elapsed != null) {
      bubble.appendChild(el("div", "msg__meta", "Готово · " + formatElapsed(msg.elapsed) + " ›"));
    }
    if (msg.error) {
      bubble.appendChild(el("div", "msg__err", msg.error));
    } else if (msg.content) {
      renderMarkdownInto(bubble, msg.content);
    }

    if (msg.image) bubble.appendChild(imageNode(msg));
    if (msg.video) bubble.appendChild(videoNode(msg));
    if (msg.audio) bubble.appendChild(audioNode(msg));
    if (msg.build) bubble.appendChild(buildNode(msg, index));

    wrap.appendChild(toolsNode(msg, index));
    return wrap;
  }

  var sayAudio = null;
  function stopSay(btn) {
    if (sayAudio) { try { sayAudio.pause(); } catch (e) {} sayAudio = null; }
    if (window.speechSynthesis) { try { window.speechSynthesis.cancel(); } catch (e) {} }
    if (btn) btn.textContent = "Озвучить";
  }

  function plainSpeech(text) {
    return String(text || "")
      .replace(/```[\s\S]*?```/g, " код ")
      .replace(/`[^`]*`/g, " ")
      .replace(/[#*_`>|]/g, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 3000);
  }

  async function speakText(text, btn) {
    if (sayAudio || (window.speechSynthesis && window.speechSynthesis.speaking)) { stopSay(btn); return; }
    var plain = plainSpeech(text);
    if (!plain) return;
    btn.textContent = "Стоп";
    try {
      var alive = await builderAlive();
      if (alive) {
        var res = await fetchBuilder("/agent/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: plain, lang: /[а-яё]/i.test(plain) ? "ru" : "en", voice: settings.voice || "auto" })
        }, 180000);
        var data = await res.json();
        if (data && data.ok && data.b64) {
          var blob = base64ToBlob(data.b64, /\.wav$/i.test(data.name) ? "audio/wav" : "audio/mpeg");
          var url = URL.createObjectURL(blob);
          var audio = new Audio(url);
          sayAudio = audio;
          audio.onended = function () { URL.revokeObjectURL(url); if (sayAudio === audio) { sayAudio = null; btn.textContent = "Озвучить"; } };
          audio.onerror = function () { URL.revokeObjectURL(url); if (sayAudio === audio) { sayAudio = null; btn.textContent = "Озвучить"; } };
          await audio.play();
          return;
        }
      }
    } catch (e) {}
    if (window.speechSynthesis && window.SpeechSynthesisUtterance) {
      try {
        var u = new SpeechSynthesisUtterance(plain);
        u.lang = /[а-яё]/i.test(plain) ? "ru-RU" : "en-US";
        u.onend = function () { btn.textContent = "Озвучить"; };
        window.speechSynthesis.speak(u);
        return;
      } catch (e) {}
    }
    btn.textContent = "Озвучить";
  }

  function toolsNode(msg, index) {
    var bar = el("div", "msg__tools");

    if (msg.content) {
      var copy = el("button", "tool-btn", "Копировать");
      copy.type = "button";
      copy.addEventListener("click", function () { copyText(msg.content, copy); });
      bar.appendChild(copy);
    }

    if (msg.content) {
      var say = el("button", "tool-btn", "Озвучить");
      say.type = "button";
      say.addEventListener("click", function () { speakText(msg.content, say); });
      bar.appendChild(say);
    }

    var chat = getChat();
    if (chat && index === chat.messages.length - 1) {
      var retry = el("button", "tool-btn", "Ещё раз");
      retry.type = "button";
      retry.addEventListener("click", function () { retryLast(index); });
      bar.appendChild(retry);
    }

    return bar;
  }

  function imageNode(msg) {
    var fig = el("figure", "genimg");
    if (msg.image.data) {
      var img = el("img");
      img.src = msg.image.data;
      img.alt = msg.image.prompt || "Сгенерированное изображение";
      img.loading = "lazy";
      fig.appendChild(img);
    }
    fig.appendChild(el("figcaption", "genimg__cap", msg.image.prompt || ""));

    var bar = el("div", "genimg__bar");
    if (msg.image.data) {
      var dl = el("button", "tool-btn", "Скачать");
      dl.type = "button";
      dl.addEventListener("click", function () {
        download(dataUrlToBlob(msg.image.data), "likeef-image.jpg");
      });
      bar.appendChild(dl);

      var more = el("button", "tool-btn", "Ещё вариант");
      more.type = "button";
      more.addEventListener("click", function () { runImage(msg.image.prompt, true); });
      bar.appendChild(more);
    }
    fig.appendChild(bar);
    return fig;
  }

  function videoNode(msg) {
    var box = el("div", "genvideo");
    if (msg.video.url) {
      var v = el("video");
      v.src = msg.video.url;
      v.controls = true;
      v.loop = true;
      v.playsInline = true;
      v.addEventListener("loadedmetadata", function () {
        if (v.duration === Infinity) {
          v.currentTime = 1e101;
          v.addEventListener("timeupdate", function fix() {
            v.removeEventListener("timeupdate", fix);
            v.currentTime = 0;
          });
        }
      });
      box.appendChild(v);

      var bar = el("div", "genimg__bar");
      var dl = el("button", "tool-btn", "Скачать видео");
      dl.type = "button";
      dl.addEventListener("click", function () {
        fetch(msg.video.url).then(function (r) { return r.blob(); }).then(function (b) {
          download(b, msg.video.name || "likeef-video.webm");
        });
      });
      bar.appendChild(dl);
      box.appendChild(bar);
    } else {
      box.appendChild(el("div", "genimg__cap", "Видео было в прошлой сессии — его нужно собрать заново."));
    }
    if (msg.video.scenes && msg.video.scenes.length) {
      box.appendChild(el("div", "genimg__cap", msg.video.scenes.join(" · ")));
    }
    return box;
  }

  function audioNode(msg) {
    var a = msg.audio || {};
    var box = el("div", "genaudio");
    if (a.url) {
      var au = el("audio");
      au.src = a.url;
      au.controls = true;
      au.preload = "metadata";
      box.appendChild(au);

      var bar = el("div", "genimg__bar");
      var dl = el("button", "tool-btn", a.isSong ? "Скачать песню" : "Скачать аудио");
      dl.type = "button";
      dl.addEventListener("click", function () {
        var link = document.createElement("a");
        link.href = a.url;
        link.download = a.name || "audio.mp3";
        document.body.appendChild(link);
        link.click();
        setTimeout(function () { link.remove(); }, 1000);
      });
      bar.appendChild(dl);
      if (a.isSong && a.title) {
        var again = el("button", "tool-btn", "Повторить песню");
        again.type = "button";
        again.addEventListener("click", function () {
          if (a.req) runSong(a.req);
        });
        bar.appendChild(again);
      }
      box.appendChild(bar);
    } else {
      box.appendChild(el("div", "genimg__cap", "Аудио было в прошлой сессии — сгенерируйте заново."));
    }
    if (a.title) box.appendChild(el("div", "genimg__cap", "Песня «" + a.title + "»" + (a.style ? " · " + a.style : "") + (a.bpm ? " · " + a.bpm + " BPM" : "")));
    if (a.lyrics && a.lyrics.length) {
      var pre = el("pre", "audio__lyrics");
      pre.textContent = a.lyrics.join("\n");
      box.appendChild(pre);
    }
    if (a.text && !a.lyrics) box.appendChild(el("div", "genimg__cap", a.text.slice(0, 200)));
    return box;
  }

  function buildNode(msg, index) {
    var box = el("div", "build");
    var b = msg.build || {};

    if (b.state === "running") {
      var st = el("div", "msg__status");
      st.appendChild(el("span", "spinner"));
      st.appendChild(el("span", null, b.text || "Собираю EXE"));
      box.appendChild(st);
      return box;
    }

    if (b.state === "done") {
      box.appendChild(el("div", "build__title", "Готово: " + (b.name || "программа")));
      if (b.size) {
        var sz = b.size < 1048576 ? Math.max(1, Math.round(b.size / 1024)) + " КБ" : (b.size / 1048576).toFixed(1) + " МБ";
        box.appendChild(el("div", "build__meta", sz + (b.note ? " · " + b.note : "")));
      }
      if (b.url) {
        var nm = b.name || "";
        var label = /\.apk$/i.test(nm) ? "Скачать APK" : (/\.jar$/i.test(nm) ? "Скачать JAR" : (/\.zip$/i.test(nm) ? "Скачать ZIP" : (/\.(bat|cmd|ps1|py|js|vbs|sh)$/i.test(nm) ? "Скачать файл" : "Скачать EXE")));
        var dl = el("button", "btn btn--primary", label);
        dl.type = "button";
        dl.addEventListener("click", function () {
          var a = document.createElement("a");
          a.href = b.url;
          a.download = b.name || "program.exe";
          document.body.appendChild(a);
          a.click();
          setTimeout(function () { a.remove(); }, 1000);
        });
        box.appendChild(dl);
      } else {
        box.appendChild(el("div", "build__meta", "Файл собран в прошлой сессии — соберите заново."));
      }
      return box;
    }

    if (b.state === "unsupported") {
      box.appendChild(el("div", "build__title", "EXE для этого языка не собирается"));
      box.appendChild(el("div", "build__meta", "Сборка в EXE поддерживается для C#, Python и Java. Исходник можно скачать кнопкой под кодом."));
      return box;
    }

    if (b.state === "offline") {
      box.appendChild(el("div", "build__title", "LikeEF.exe не запущен на этом компьютере"));
      var p1 = el("div", "build__meta");
      p1.textContent = "Сборка идёт локально через LikeEF.exe. Откройте LikeEF.exe на этом ПК (значок в трее) — сборка продолжится сама, как только он появится.";
      box.appendChild(p1);
      var again = el("button", "tool-btn", "Собрать снова");
      again.type = "button";
      again.addEventListener("click", function () { retryBuild(index); });
      box.appendChild(again);
      startWaitAgent(index);
      return box;
    }

    box.appendChild(el("div", "build__title", "Не собралось"));
    if (b.text) box.appendChild(el("div", "build__meta", b.text));
    if (b.log) {
      var pre = el("pre", "build__log");
      pre.textContent = b.log;
      box.appendChild(pre);
    }
    var retry = el("button", "tool-btn", "Попробовать снова");
    retry.type = "button";
    retry.addEventListener("click", function () { retryBuild(index); });
    box.appendChild(retry);
    return box;
  }

  function retryBuild(index) {
    var chat = getChat();
    if (!chat || !chat.messages[index]) return;
    var b = chat.messages[index].build || {};
    if (b.code) buildExe(chat, index, b.code, 0, b.lang);
  }

  function extractCode(text, langs) {
    var re = /```([\w+#-]*)\n([\s\S]*?)(?:```|$)/g;
    var m, best = null;
    while ((m = re.exec(String(text || "")))) {
      var lang = (m[1] || "").toLowerCase();
      if ((!langs.length || langs.indexOf(lang) !== -1) && (!best || m[2].length > best.length)) best = m[2];
    }
    return best;
  }

  function buildLang() {
    var l = settings.lang || "auto";
    return l === "auto" ? "csharp" : l;
  }

  function stripCode(text) {
    return String(text || "")
      .replace(/```[\w+#-]*\n[\s\S]*?(?:```|$)/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  function extractLooseCode(text, lang) {
    var t = String(text || "");
    var m;
    if (lang === "python") {
      m = t.match(/(?:^|\n)((?:import |from |def |class |if __name__)[\s\S]+)$/);
      return m ? m[1].trim() : "";
    }
    if (lang === "java" || lang === "apk") {
      m = t.match(/(?:^|\n)((?:package |import |public\s+(?:final\s+)?class)[\s\S]+)$/);
      return m ? m[1].trim() : "";
    }
    m = t.match(/(?:^|\n)((?:using\s+System|namespace\s|public\s+(?:static\s+|partial\s+)?class)[\s\S]+)$/);
    return m ? m[1].trim() : "";
  }

  async function requestProgramCode(userText, chatMode, lang) {
    var what = {
      csharp: "Windows-программа на C# (WinForms, .NET 10, один файл Program.cs)",
      python: "программа на Python (tkinter, только стандартная библиотека, один файл .py)",
      java: "программа на Java (Swing, один public class с main, один файл .java)",
      apk: "Android-приложение (один файл MainActivity.java, package com.lk.app, только android.* и java.*, без XML и androidx)"
    }[lang] || "программа на C# (WinForms)";
    var fence = lang === "python" ? "python" : (lang === "csharp" ? "csharp" : "java");
    var prompt =
      "Пользователь просит: " + String(userText || "").trim() + "\n" +
      "Сделай это сам, без уточняющих вопросов: придумай самый простой, но красивый и полностью законченный вариант и сразу верни готовый код. " +
      "Формат ответа: ровно один блок ```" + fence + " с полным компилируемым файлом — " + what + ". " +
      "Без заглушек, TODO и незаконченных методов. После блока — одна короткая строка, что делает программа.";
    var res = await fetchRetry(api() + "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: prompt, history: [], mode: chatMode, lang: lang === "apk" ? "java" : lang, model: settings.model || "auto" }),
      signal: controller ? controller.signal : undefined
    }, 2);
    if (!res.ok) return "";
    var data = await res.json();
    var ans = String(data.answer || "");
    return extractCode(ans, codeLangs(lang) || []) || extractLooseCode(ans, lang);
  }

  function codeLangs(lang) {
    return {
      csharp: ["csharp", "cs", "c#", "dotnet"],
      python: ["python", "py"],
      java: ["java"],
      apk: ["java"]
    }[lang] || null;
  }

  function langLabel(lang) {
    return { csharp: "C#", python: "Python", java: "Java", apk: "Java (Android)", html: "HTML", cpp: "C++" }[lang] || lang;
  }

  function guessProgramName(code, lang) {
    var text = String(code || "");
    var first = text.split("\n")[0];
    if (lang === "apk") return "App";
    if (lang === "java") {
      var jm = text.match(/public\s+(?:final\s+)?class\s+([A-Za-z_][A-Za-z0-9_]*)/) || text.match(/class\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (jm) return jm[1];
      return "App";
    }
    if (lang === "python") {
      var pm = first.match(/([A-Za-z][A-Za-z0-9_]*)\.py/);
      if (pm) return pm[1];
      return "App";
    }
    var m = first.match(/([A-Za-z][A-Za-z0-9_]*)\.cs/);
    if (m) return m[1];
    var cls = text.match(/class\s+([A-Za-z][A-Za-z0-9_]*)/);
    if (cls) return cls[1].slice(0, 30);
    return "LikeApp";
  }

  function maskCSharp(s) {
    var out = "";
    var i = 0, n = s.length, mode = 0;
    while (i < n) {
      var c = s[i], nx = s[i + 1];
      if (mode === 0) {
        if (c === "/" && nx === "/") { mode = 1; out += "  "; i += 2; continue; }
        if (c === "/" && nx === "*") { mode = 2; out += "  "; i += 2; continue; }
        if (c === "@" && nx === '"') { mode = 4; out += "  "; i += 2; continue; }
        if (c === '"') { mode = 3; out += " "; i++; continue; }
        if (c === "'") { mode = 5; out += " "; i++; continue; }
        out += c; i++; continue;
      }
      if (mode === 1) { if (c === "\n") { mode = 0; out += "\n"; } else out += " "; i++; continue; }
      if (mode === 2) { if (c === "*" && nx === "/") { mode = 0; out += "  "; i += 2; continue; } out += c === "\n" ? "\n" : " "; i++; continue; }
      if (mode === 3) { if (c === "\\") { out += "  "; i += 2; continue; } if (c === '"') mode = 0; out += c === "\n" ? "\n" : " "; i++; continue; }
      if (mode === 4) { if (c === '"' && nx === '"') { out += "  "; i += 2; continue; } if (c === '"') { mode = 0; out += " "; i++; continue; } out += c === "\n" ? "\n" : " "; i++; continue; }
      if (mode === 5) { if (c === "\\") { out += "  "; i += 2; continue; } if (c === "'") mode = 0; out += c === "\n" ? "\n" : " "; i++; continue; }
    }
    return out;
  }

  /* Чинит типичную ошибку CS8803: код верхнего уровня после классов (часто [STAThread] static void Main()). */
  function fixCSharpAmbiguousTimer(code) {
    try {
      var s = String(code || "");
      var masked = maskCSharp(s);
      if (!/\bTimer\b/.test(masked)) return s;
      var hasWin = /using\s+System\.Windows\.Forms\s*;/.test(masked);
      var hasOther = /using\s+System\.Threading\s*;/.test(masked) || /using\s+System\.Timers\s*;/.test(masked);
      if (!hasWin || !hasOther) return s;
      var re = /\bTimer\b/g;
      var m;
      var hits = [];
      while ((m = re.exec(masked))) {
        var before = m.index > 0 ? masked.charAt(m.index - 1) : "";
        if (before === ".") continue;
        hits.push(m.index);
      }
      for (var i = hits.length - 1; i >= 0; i--) {
        s = s.slice(0, hits[i]) + "System.Windows.Forms.Timer" + s.slice(hits[i] + 5);
      }
      return s;
    } catch (e) { return code; }
  }

  function sanitizeCSharp(code) {
    return fixCSharpAmbiguousTimer(sanitizeCSharpCore(code));
  }

  function sanitizeCSharpCore(code) {
    var s = String(code || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    s = s.replace(/^\s*```[a-zA-Z#+]*\s*\n/, "").replace(/\n\s*```\s*$/, "");
    try {
      var masked = maskCSharp(s);
      var depth = 0;
      for (var k = 0; k < masked.length; k++) {
        if (masked[k] === "{") depth++;
        else if (masked[k] === "}") depth = Math.max(0, depth - 1);
      }
      if (depth > 0 && depth <= 6) { s += "\n" + new Array(depth + 1).join("}\n"); masked = maskCSharp(s); }
      function topItems(mk) {
        var items = [], i = 0, n = mk.length;
        while (i < n) {
          while (i < n && /\s/.test(mk[i])) i++;
          if (i >= n) break;
          var start = i, d = 0;
          while (i < n) {
            var c = mk[i];
            if (c === "{") d++;
            else if (c === "}") { d--; if (d <= 0) { i++; break; } }
            else if (c === ";" && d === 0) { i++; break; }
            i++;
          }
          if (i === start) break;
          items.push({ start: start, end: i, text: mk.slice(start, i) });
        }
        return items;
      }
      var items = topItems(masked);
      function isTypeDecl(t) { return /^\s*(?:\[[^\]]*\]\s*)*(?:(?:public|internal|private|protected|static|partial|sealed|abstract|readonly|file|new|unsafe)\s+)*(?:class|struct|record|interface|enum)\b/.test(t); }
      function isNamespace(t) { return /^\s*namespace\b/.test(t); }
      function isUsing(t) { return /^\s*(?:global\s+)?using\b/.test(t); }
      var seenDecl = false, declItem = null, tailItems = [];
      for (var j = 0; j < items.length; j++) {
        var it = items[j];
        if (isUsing(it.text) || /^\s*\[assembly\s*:/.test(it.text)) continue;
        if (isNamespace(it.text) || isTypeDecl(it.text)) { seenDecl = true; declItem = it; continue; }
        if (seenDecl) tailItems.push(it);
      }
      if (!tailItems.length) return s;
      var tailStart = tailItems[0].start;
      var tailEnd = tailItems[tailItems.length - 1].end;
      var tail = s.slice(tailStart, tailEnd).trim();
      var headMasked = masked.slice(0, tailStart);
      var tailMasked = masked.slice(tailStart, tailEnd);
      var headHasMain = /\bMain\s*\(/.test(headMasked);
      var tailHasMain = /\bMain\s*\(/.test(tailMasked);
      var head = s.slice(0, tailStart).replace(/\s+$/, "");
      var rest = s.slice(tailEnd).replace(/^\s+/, "");
      if (tailHasMain && headHasMain) { s = head + (rest ? "\n" + rest : "") + "\n"; return s; }
      var wrap = "";
      if (tailHasMain) {
        wrap = "static class Program\n{\n" + tail + "\n}\n";
      } else if (!headHasMain) {
        wrap = "static class Program\n{\n    [System.STAThread]\n    static void Main()\n    {\n" + tail.replace(/^/gm, "        ") + "\n    }\n}\n";
      } else {
        s = head + (rest ? "\n" + rest : "") + "\n";
        return s;
      }
      if (declItem && isNamespace(declItem.text)) {
        var closeIdx = masked.lastIndexOf("}", declItem.end - 1);
        if (closeIdx >= declItem.start) {
          s = s.slice(0, closeIdx) + "\n" + wrap + s.slice(closeIdx, tailStart) + (rest ? "\n" + rest : "");
          return s;
        }
      }
      s = head + "\n\n" + wrap + (rest ? "\n" + rest : "");
    } catch (e) {}
    return s;
  }

  async function requestFix(code, log, lang) {
    var spec = {
      csharp: "Исправь код и верни полный компилируемый файл Program.cs на C# (WinForms, .NET 10)",
      python: "Исправь код и верни полный рабочий файл .py на Python 3 (tkinter, только стандартная библиотека)",
      java: "Исправь код и верни полный файл .java (один public class с main, Swing, только JDK)",
      apk: "Исправь код и верни полный файл MainActivity.java для Android (package com.lk.app; public class MainActivity extends android.app.Activity; только android.* и java.*, без androidx, без XML и R.*)"
    }[lang] || "Исправь код и верни полный файл";
    var fence = lang === "csharp" ? "csharp" : (lang === "python" ? "python" : "java");
    var hint = lang === "csharp" ? " Обязательно: весь код и точка входа [STAThread] public static void Main() — ВНУТРИ класса (например, class Program). Не используй инструкции верхнего уровня (top-level statements) и не пиши ничего после закрывающей скобки класса — это ошибка CS8803. Для таймера используй System.Windows.Forms.Timer (не подключай using System.Threading или пиши System.Threading.Timer полностью — иначе CS0104). Верни полный исправленный файл заново." : "";
    var prompt = "Сборка программы не удалась. " + spec + " в одном блоке ```" + fence + ". Только код, без пояснений." + hint + "\n\n" +
      "Ошибки сборки:\n" + String(log).slice(-1500) +
      "\n\nТекущий код:\n```" + fence + "\n" + code + "\n```";
    var res = await fetchRetry(api() + "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: prompt, history: [], mode: "exe", lang: lang, model: settings.model || "auto" }),
      signal: controller ? controller.signal : undefined
    }, 2);
    if (!res.ok) return "";
    var data = await res.json();
    var ans = String(data.answer || "");
    return extractCode(ans, codeLangs(lang) || []) || extractLooseCode(ans, lang) || "";
  }

  async function buildExe(chat, aiIndex, codeOverride, attempt, langOverride) {
    attempt = attempt || 0;
    var msg = chat.messages[aiIndex];
    if (!msg) return;

    var lang = langOverride || buildLang();
    var langs = codeLangs(lang);
    if (!langs) {
      msg.build = { state: "unsupported", lang: lang };
      refresh(aiIndex);
      saveChats();
      return;
    }

    var code = codeOverride || extractCode(msg.content, langs);
    if (code && lang === "csharp") code = sanitizeCSharp(code);
    if (!code) {
      msg.build = { state: "error", text: "В ответе нет блока кода на " + langLabel(lang) + " — собирать нечего." };
      refresh(aiIndex);
      return;
    }

    msg.build = { state: "running", text: "Проверяю LK Agent" };
    refresh(aiIndex);
    saveChats();

    var agentOk = false;
    try {
      var health = await fetchBuilder("/health", {}, 2500);
      agentOk = !!health.ok;
    } catch (e) { agentOk = false; }
    if (!agentOk) {
      try {
        if (await findLocalAgent()) {
          var health2 = await fetchBuilder("/health", {}, 2500);
          agentOk = !!health2.ok;
        }
      } catch (e2) {}
    }
    if (!agentOk) {
      msg.build = { state: "offline", code: code, lang: lang };
      refresh(aiIndex);
      saveChats();
      return;
    }

    msg.build = { state: "running", text: lang === "apk" ? "Собираю APK (Android SDK, 5–20 секунд)" : (lang === "python" ? "Собираю EXE через PyInstaller (15–60 секунд)" : (lang === "java" ? "Компилирую Java (2–10 секунд)" : "Компилирую EXE (6–30 секунд)")) };
    refresh(aiIndex);

    try {
      var name = guessProgramName(code, lang);
      var res = await fetchBuilder("/build", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lang: lang, name: name, code: code })
      }, 240000);
      var data = await res.json();

      if (!data.ok) {
        if (attempt < 2) {
          msg.build = { state: "running", text: "Ошибка сборки — исправляю код" };
          refresh(aiIndex);
          var fixed = "";
          try { fixed = await requestFix(code, data.log || data.error || "", lang); } catch (e) { fixed = ""; }
          if (fixed && fixed !== code) {
            return buildExe(chat, aiIndex, fixed, attempt + 1, lang);
          }
        }
        msg.build = {
          state: "error",
          text: data.error || "Компилятор вернул ошибку",
          log: String(data.log || "").slice(-2500),
          code: code,
          lang: lang
        };
        refresh(aiIndex);
        saveChats();
        return;
      }

      var fileRes = await fetchBuilder(data.file, {}, 90000);
      var blob = await fileRes.blob();
      msg.build = {
        state: "done",
        url: URL.createObjectURL(blob),
        name: data.name || name + ".exe",
        size: data.size || blob.size,
        note: attempt ? "Код исправлен после ошибки сборки" : ""
      };
    } catch (e) {
      msg.build = { state: "error", text: friendlyError(e), code: code, lang: lang };
    }
    refresh(aiIndex);
    saveChats();
  }

  /* ---------- скрипты, датапаки, APK ---------- */

  function extractFirstCode(text) {
    var re = /```([\w+-]*)\n([\s\S]*?)(?:```|$)/g;
    var m = re.exec(String(text || ""));
    if (!m) return null;
    return { lang: (m[1] || "").toLowerCase(), code: m[2].replace(/\s+$/, "") };
  }

  function parseDatapackFiles(text) {
    var re = /```([\w+-]*)\n([\s\S]*?)(?:```|$)/g;
    var m, out = [];
    while ((m = re.exec(String(text || "")))) {
      var lines = m[2].split("\n");
      var first = (lines[0] || "").trim();
      var pm = first.match(/^(?:#|\/\/|;|--|<!--|::)\s*(?:path:\s*)?([\w./\\-]+\.(?:json|mcfunction|mcmeta|txt))(?:\s*-->)?$/i);
      if (!pm) continue;
      var p = pm[1].replace(/\\/g, "/").replace(/^\/+/, "");
      if (p.indexOf("..") !== -1) continue;
      out.push({ path: p, content: lines.slice(1).join("\n").replace(/\s+$/, "") });
    }
    return out;
  }

  var aliveCache = { at: 0, ok: false };
  async function findLocalAgent() {
    if (settings.useCloudAgent) return "";
    var base = String(settings.builderUrl || BUILDER_DEFAULT);
    if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i.test(base)) return "";
    var probes = [];
    for (var p = 57321; p <= 57340; p++) {
      (function (port) {
        var ctrl = new AbortController();
        var t = setTimeout(function () { ctrl.abort(); }, 900);
        probes.push(fetch("http://127.0.0.1:" + port + "/health", { signal: ctrl.signal }).then(function (r) {
          clearTimeout(t);
          return r.ok ? "http://127.0.0.1:" + port : "";
        }).catch(function () { clearTimeout(t); return ""; }));
      })(p);
    }
    var res = await Promise.all(probes);
    for (var i = 0; i < res.length; i++) {
      if (res[i]) {
        settings.builderUrl = res[i];
        saveSettings();
        aliveCache = { at: 0, ok: false };
        return res[i];
      }
    }
    return "";
  }

  var waitAgentTimer = null;
  function startWaitAgent(index) {
    if (waitAgentTimer) return;
    var tries = 0;
    waitAgentTimer = setInterval(async function () {
      tries++;
      var chat = getChat();
      var m = chat && chat.messages[index];
      if (!m || !m.build || m.build.state !== "offline" || tries > 60) {
        clearInterval(waitAgentTimer);
        waitAgentTimer = null;
        return;
      }
      if (busy) return;
      var ok = false;
      try { ok = await builderAlive(); } catch (e) {}
      if (ok) {
        clearInterval(waitAgentTimer);
        waitAgentTimer = null;
        retryBuild(index);
      }
    }, 3000);
  }

  async function builderAlive() {
    if (Date.now() - aliveCache.at < 4000) return aliveCache.ok;
    try {
      var r = await fetchBuilder("/health", {}, 1500);
      aliveCache = { at: Date.now(), ok: !!r.ok };
    } catch (e) {
      aliveCache = { at: Date.now(), ok: false };
    }
    if (!aliveCache.ok) {
      try {
        var found = await findLocalAgent();
        if (found) {
          var r2 = await fetchBuilder("/health", {}, 1500);
          aliveCache = { at: Date.now(), ok: !!r2.ok };
        }
      } catch (e2) {}
    }
    return aliveCache.ok;
  }

  function base64ToBlob(b64, mime) {
    var bin = atob(b64);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime || "application/octet-stream" });
  }

  async function finishScript(chat, aiIndex) {
    var msg = chat.messages[aiIndex];
    if (!msg) return;
    var block = extractFirstCode(msg.content);
    if (!block) return;
    var name = guessFileName(block.lang, block.code);
    var blob = new Blob([block.code], { type: "text/plain;charset=utf-8" });
    msg.build = { state: "running", text: "Сохраняю скрипт" };
    refresh(aiIndex);

    var savedPath = "";
    try {
      if (await builderAlive()) {
        var res = await fetchBuilder("/agent/fs.write", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: "Desktop\\" + name, content: block.code })
        }, 30000);
        var data = await res.json();
        if (data && data.ok) savedPath = data.path;
      }
    } catch (e) {}

    msg.build = {
      state: "done",
      url: URL.createObjectURL(blob),
      name: name,
      size: blob.size,
      note: savedPath ? ("Сохранено на рабочий стол: " + savedPath) : "LK Agent не запущен — скачайте файл кнопкой"
    };
    refresh(aiIndex);
    saveChats();
  }

  async function finishDatapack(chat, aiIndex) {
    var msg = chat.messages[aiIndex];
    if (!msg) return;
    var files = parseDatapackFiles(msg.content);
    if (!files.length) return;
    msg.build = { state: "running", text: "Сохраняю файлы датапака" };
    refresh(aiIndex);

    try {
      if (!(await builderAlive())) {
        msg.build = { state: "offline" };
        refresh(aiIndex);
        return;
      }
      var base = "Minecraft\\datapack-" + Date.now().toString(36);
      for (var i = 0; i < files.length; i++) {
        await fetchBuilder("/agent/fs.write", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: base + "\\" + files[i].path, content: files[i].content })
        }, 30000);
      }
      var zipRes = await (await fetchBuilder("/agent/zip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: base })
      }, 30000)).json();
      var zipPath = zipRes && zipRes.ok ? zipRes.path : "";
      var blob = null;
      if (zipPath) {
        var b64 = await (await fetchBuilder("/agent/readb64", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: zipPath })
        }, 30000)).json();
        if (b64 && b64.ok) blob = base64ToBlob(b64.b64, "application/zip");
      }
      msg.build = {
        state: "done",
        url: blob ? URL.createObjectURL(blob) : "",
        name: zipPath ? zipPath.split("\\").pop() : "datapack.zip",
        size: blob ? blob.size : 0,
        note: "Датапак: положите ZIP в .minecraft\\saves\\<мир>\\datapacks"
      };
    } catch (e) {
      msg.build = { state: "error", text: friendlyError(e) };
    }
    refresh(aiIndex);
    saveChats();
  }

  /* ---------- агент ---------- */

  var TOOLS_SAFE = { "fs.list": 1, "fs.read": 1, "http": 1, "search": 1, "sys": 1, "doc": 1 };
  var autoApprove = {};

  function parseToolCalls(text) {
    var re = /```tool[^\n]*\n([\s\S]*?)(?:```|$)/g;
    var out = [];
    var m;
    while ((m = re.exec(String(text || "")))) {
      try {
        var obj = JSON.parse(m[1].trim());
        if (obj && obj.name) out.push({ name: String(obj.name), args: obj.args || {} });
      } catch (e) {}
    }
    return out;
  }

  function toolArgsText(args) {
    try { return JSON.stringify(args || {}, null, 2); } catch (e) { return String(args); }
  }

  function askToolPermission(chat, call) {
    if (settings.autonomy || autoApprove[chat.id]) return Promise.resolve(true);
    if (TOOLS_SAFE[call.name]) return Promise.resolve(true);
    return new Promise(function (resolve) {
      var box = el("div", "tool-ask");
      var title = el("div", "tool-ask__title", "Агент хочет выполнить: " + call.name);
      var pre = el("pre", "tool-ask__args", toolArgsText(call.args));
      var row = el("div", "tool-ask__row");
      var label = el("label", "tool-ask__check");
      var check = document.createElement("input");
      check.type = "checkbox";
      label.appendChild(check);
      label.appendChild(document.createTextNode(" разрешать в этом чате"));
      var ok = el("button", "btn btn--primary", "Разрешить");
      ok.type = "button";
      var no = el("button", "btn btn--ghost", "Отменить");
      no.type = "button";
      row.appendChild(ok);
      row.appendChild(no);
      row.appendChild(label);
      box.appendChild(title);
      box.appendChild(pre);
      box.appendChild(row);
      els.thread.appendChild(box);
      scrollToBottom(true);

      function finish(allow) {
        if (allow && check.checked) autoApprove[chat.id] = true;
        title.textContent = (allow ? "Разрешено: " : "Отменено: ") + call.name;
        if (row.parentNode) row.remove();
        resolve(allow);
      }
      ok.addEventListener("click", function () { finish(true); });
      no.addEventListener("click", function () { finish(false); });
    });
  }

  function agentEndpoint(name) {
    return ({
      "fs.list": "fs.list", "fs.read": "fs.read", "fs.write": "fs.write", "fs.delete": "fs.delete",
      "fs.mkdir": "fs.mkdir", "shell": "shell", "http": "http", "search": "search", "download": "download",
      "doc": "doc", "screen": "screen", "open": "open", "sys": "sys"
    })[name] || null;
  }

  async function executeAgentTool(call) {
    var ep = agentEndpoint(call.name);
    if (!ep) return JSON.stringify({ ok: false, error: "Неизвестный инструмент: " + call.name });
    try {
      var res = await fetchBuilder("/agent/" + ep, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(call.args || {})
      }, 180000);
      var text = await res.text();
      if (!res.ok) return JSON.stringify({ ok: false, error: "HTTP " + res.status + ": " + text.slice(0, 200) });
      return text.slice(0, 6000);
    } catch (e) {
      return JSON.stringify({ ok: false, error: "LK Agent не отвечает. Запустите LK-Agent.exe (LK-Builder.exe) на компьютере." });
    }
  }

  async function runAgentTurn(input, opts) {
    opts = opts || {};
    var depth = opts.depth || 0;
    var chat = ensureChat();
    var history = historyOf(chat);

    if (opts.isTool) {
      var idxT = pushMessage(chat, { role: "tool", content: input, tname: opts.tname || "инструмент" });
      els.thread.appendChild(messageNode(chat.messages[idxT], idxT));
    } else {
      var idxU = pushMessage(chat, { role: "user", content: input });
      els.thread.appendChild(messageNode(chat.messages[idxU], idxU));
    }
    setWelcome(false);

    var aiIndex = pushMessage(chat, { role: "assistant", content: "", pending: true, status: depth ? ("Думаю и действую · шаг " + (depth + 1)) : "Думаю и действую" });
    var node = messageNode(chat.messages[aiIndex], aiIndex);
    els.thread.appendChild(node);
    scrollToBottom(true);
    if (depth === 0) startBusy();

    var prompt = opts.isTool ? ("Результат инструмента " + (opts.tname || "") + ":\n" + input) : input;
    var t0 = Date.now();
    var acc = "";
    var started = false;
    var bubble = node.querySelector(".msg__bubble");
    var lastPaint = 0, timer = null;

    function paint() {
      var now = Date.now();
      if (now - lastPaint < 70) {
        if (timer) return;
        timer = setTimeout(function () { timer = null; paint(); }, 70);
        return;
      }
      lastPaint = now;
      if (!started) { bubble.innerHTML = ""; started = true; }
      renderMarkdownInto(bubble, acc);
      bubble.classList.add("cursor");
      scrollToBottom();
    }

    var recurse = false;
    try {
      var res = await fetchRetry(api() + "/api/chat/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: prompt, history: history, mode: "agent", lang: "auto", memory: settings.memory || "", model: settings.model || "auto" }),
        signal: controller ? controller.signal : undefined
      });

      if (!res.ok) {
        var detail = "";
        try { detail = (await res.json()).error || ""; } catch (e) {}
        throw new Error(detail || ("Сервер ответил " + res.status));
      }

      var reader = res.body.getReader();
      var dec = new TextDecoder();
      while (true) {
        var chunk = await readWithTimeout(reader, 15000);
        if (chunk.done) break;
        acc += dec.decode(chunk.value, { stream: true });
        paint();
      }
      acc += dec.decode();
      paint();
      bubble.classList.remove("cursor");

      var msg = chat.messages[aiIndex];
      msg.pending = false;
      msg.elapsed = Date.now() - t0;
      msg.content = acc.trim() || "…";
      saveChats();
      refresh(aiIndex);

      var calls = parseToolCalls(acc);
      if (calls.length && depth < 30) {
        var parts = [];
        var names = [];
        for (var ci = 0; ci < calls.length; ci++) {
          var allow = await askToolPermission(chat, calls[ci]);
          var one = allow
            ? await executeAgentTool(calls[ci])
            : JSON.stringify({ ok: false, error: "Пользователь отменил действие." });
          parts.push("[" + calls[ci].name + "] " + one);
          names.push(calls[ci].name);
        }
        recurse = true;
        await runAgentTurn(parts.join("\n"), { isTool: true, tname: names.join(", "), depth: depth + 1 });
        return;
      }
    } catch (e) {
      bubble.classList.remove("cursor");
      var m = chat.messages[aiIndex];
      m.pending = false;
      if (e && e.name === "AbortError") {
        m.content = acc.trim();
        if (!m.content) m.error = "Остановлено.";
      } else {
        m.error = friendlyError(e);
      }
      saveChats();
      refresh(aiIndex);
    } finally {
      if (timer) { clearTimeout(timer); timer = null; }
      if (!recurse) endBusy();
    }
  }

  function renderThread() {
    var chat = getChat();
    els.thread.innerHTML = "";
    var msgs = chat ? chat.messages : [];
    setWelcome(!msgs.length);
    els.title.textContent = chat ? chat.title : "LikeEF";
    msgs.forEach(function (m, i) { els.thread.appendChild(messageNode(m, i)); });
    requestAnimationFrame(function () { scrollToBottom(true); });
  }

  function refresh(index) {
    var chat = getChat();
    if (!chat || !chat.messages[index]) return;
    var old = els.thread.querySelector('.msg[data-index="' + index + '"]');
    var node = messageNode(chat.messages[index], index);
    if (old) old.replaceWith(node);
    else els.thread.appendChild(node);
    scrollToBottom();
  }

  function setStatus(index, text) {
    var chat = getChat();
    if (!chat || !chat.messages[index]) return;
    chat.messages[index].status = text;
    refresh(index);
  }

  function fail(index, err) {
    var chat = getChat();
    if (!chat || !chat.messages[index]) return;
    var msg = chat.messages[index];
    msg.pending = false;
    msg.error = friendlyError(err);
    saveChats();
    refresh(index);
  }

  function friendlyError(err) {
    if (err && err.name === "AbortError") return "Остановлено.";
    var text = String((err && err.message) || err || "Неизвестная ошибка");
    if (/Failed to fetch|NetworkError|Load failed/i.test(text)) {
      return "Сервер не отвечает. Проверьте интернет и адрес сервера в настройках.";
    }
    return text;
  }

  /* ---------- чат ---------- */

  function historyOf(chat) {
    return chat.messages
      .filter(function (m) { return (m.role === "user" || m.role === "assistant" || m.role === "tool") && m.content && !m.error; })
      .slice(-MAX_CONTEXT)
      .map(function (m) {
        if (m.role === "tool") {
          return { role: "user", content: "Результат инструмента " + (m.tname || "") + ":\n" + String(m.content).slice(0, 3000) };
        }
        return { role: m.role, content: m.content };
      });
  }

  async function runChat(text, chatMode, lang) {
    var t0 = Date.now();
    var chat = ensureChat();
    var history = historyOf(chat);
    pushMessage(chat, { role: "user", content: text });
    els.thread.appendChild(messageNode(chat.messages[chat.messages.length - 1], chat.messages.length - 1));

    var hideCode = chatMode === "exe" || chatMode === "apk";
    var aiIndex = pushMessage(chat, { role: "assistant", content: "", pending: true, status: hideCode ? "Готовлю программу" : "Думаю" });
    var node = messageNode(chat.messages[aiIndex], aiIndex);
    els.thread.appendChild(node);
    scrollToBottom(true);
    setWelcome(false);
    startBusy();

    var acc = "";
    var started = false;
    var bubble = node.querySelector(".msg__bubble");
    var lastPaint = 0;
    var timer = null;

    function paint() {
      if (hideCode) return;
      var now = Date.now();
      if (now - lastPaint < 70) {
        if (timer) return;
        timer = setTimeout(function () { timer = null; paint(); }, 70);
        return;
      }
      lastPaint = now;
      if (!started) { bubble.innerHTML = ""; started = true; }
      renderMarkdownInto(bubble, acc);
      bubble.classList.add("cursor");
      scrollToBottom();
    }

    try {
      var res = await fetchRetry(api() + "/api/chat/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: text, history: history, mode: chatMode, lang: lang || "auto", memory: settings.memory || "", web: settings.web !== false, model: settings.model || "auto" }),
        signal: controller.signal
      });

      if (!res.ok) {
        var detail = "";
        try { detail = (await res.json()).error || ""; } catch (e) {}
        throw new Error(detail || ("Сервер ответил " + res.status));
      }

      var reader = res.body.getReader();
      var dec = new TextDecoder();
      while (true) {
        var chunk = await readWithTimeout(reader, 15000);
        if (chunk.done) break;
        acc += dec.decode(chunk.value, { stream: true });
        paint();
      }
      acc += dec.decode();

      var msg = chat.messages[aiIndex];

      if (hideCode) {
        var progLang = chatMode === "apk" ? "apk" : buildLang();
        var code = extractCode(acc, codeLangs(progLang) || []) || extractLooseCode(acc, progLang);
        if (!code) {
          msg.status = "Готовлю программу";
          code = await requestProgramCode(text, chatMode, progLang);
        }
        if (!code) {
          msg.pending = false;
          msg.status = "";
          msg.error = "Не получилось собрать программу. Нажмите «Ещё раз» или попробуйте переформулировать запрос.";
          saveChats();
          refresh(aiIndex);
          return;
        }
        var cap = stripCode(acc);
        msg.content = cap && cap.length <= 240 ? cap : "";
        await buildExe(chat, aiIndex, code, 0, progLang);
        msg.pending = false;
        msg.status = "";
        msg.elapsed = Date.now() - t0;
        saveChats();
        refresh(aiIndex);
        return;
      }

      paint();
      bubble.classList.remove("cursor");

      msg.pending = false;
      msg.status = "";
      msg.elapsed = Date.now() - t0;
      msg.content = acc.trim() || "Пустой ответ. Попробуйте переформулировать.";
      saveChats();
      refresh(aiIndex);
      if (chatMode === "script") await finishScript(chat, aiIndex);
      else if (chatMode === "datapack") await finishDatapack(chat, aiIndex);
    } catch (e) {
      bubble.classList.remove("cursor");
      var m = chat.messages[aiIndex];
      m.pending = false;
      if (hideCode) {
        m.content = "";
        m.error = (e && e.name === "AbortError") ? "Остановлено." : friendlyError(e);
      } else if (e && e.name === "AbortError") {
        m.content = acc.trim();
        if (!m.content) m.error = "Остановлено.";
      } else {
        m.error = friendlyError(e);
      }
      saveChats();
      refresh(aiIndex);
    } finally {
      endBusy();
      if (timer) { clearTimeout(timer); timer = null; }
    }
  }
  function retryLast(index) {
    var chat = getChat();
    if (!chat || busy) return;
    var userText = "";
    for (var i = index - 1; i >= 0; i--) {
      if (chat.messages[i].role === "user") { userText = chat.messages[i].content; break; }
    }
    if (!userText) return;
    chat.messages = chat.messages.slice(0, index);
    saveChats();
    renderThread();
    send(userText, true);
  }

  /* ---------- картинки ---------- */

  function cleanImagePrompt(text) {
    return String(text)
      .replace(/^(нарисуй|нарисуйте|сгенерируй|сгенерируйте|сделай|сделайте|покажи|покажите)\s+/i, "")
      .replace(/^(мне\s+)?(картинку|картинка|изображение|фото|арт|постер|иллюстрацию)\s*(с|про|о|на тему)?\s*[:,—-]?\s*/i, "")
      .trim() || String(text).trim();
  }

  async function runImage(text, again) {
    if (busy) return;
    var chat = ensureChat();
    var prompt = cleanImagePrompt(text);
    if (!again) {
      pushMessage(chat, { role: "user", content: text });
      els.thread.appendChild(messageNode(chat.messages[chat.messages.length - 1], chat.messages.length - 1));
    }

    var aiIndex = pushMessage(chat, { role: "assistant", content: "", pending: true, status: again ? "Рисую ещё вариант" : "Рисую" });
    els.thread.appendChild(messageNode(chat.messages[aiIndex], aiIndex));
    scrollToBottom(true);
    setWelcome(false);
    startBusy();

    try {
      var seed = Math.floor(Math.random() * 1e9);
      var url = api() + "/api/image?prompt=" + encodeURIComponent(prompt) +
        "&w=1024&h=1024&seed=" + seed + "&enhance=1";
      var res = await fetchRetry(url, { signal: controller.signal });
      if (!res.ok) {
        var e2 = "";
        try { e2 = (await res.json()).error || ""; } catch (e) {}
        throw new Error(e2 || "Генератор ответил " + res.status);
      }
      var blob = await res.blob();
      var dataUrl = await blobToDataUrl(blob);

      var msg = chat.messages[aiIndex];
      msg.pending = false;
      msg.content = "";
      msg.image = { prompt: prompt, data: dataUrl, seed: seed };
      saveChats();
      refresh(aiIndex);
    } catch (e) {
      fail(aiIndex, e);
    } finally {
      endBusy();
    }
  }

  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result)); };
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  }

  function dataUrlToBlob(dataUrl) {
    var parts = String(dataUrl).split(",");
    var mime = (parts[0].match(/data:([^;]+)/) || [])[1] || "image/jpeg";
    var bin = atob(parts[1]);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  /* ---------- видео ---------- */

  async function planScenes(prompt) {
    var res = await fetchRetry(api() + "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: prompt, mode: "video", history: [] }),
      signal: controller.signal
    });
    if (!res.ok) throw new Error("Не удалось придумать кадры");
    var data = await res.json();
    var raw = String(data.answer || "").trim();
    var a = raw.indexOf("[");
    var b = raw.lastIndexOf("]");
    var list = [];
    if (a !== -1 && b > a) {
      try { list = JSON.parse(raw.slice(a, b + 1)); } catch (e) { list = []; }
    }
    list = (Array.isArray(list) ? list : []).filter(function (s) {
      return s && s.prompt;
    }).slice(0, 6).map(function (s) {
      return { prompt: String(s.prompt).slice(0, 400), caption: String(s.caption || "").slice(0, 70) };
    });
    if (!list.length) {
      var shots = [
        ["wide establishing shot, cinematic, 35mm, dramatic light, high detail", String(prompt).slice(0, 55)],
        ["medium shot, soft fog, golden hour, cinematic, high detail", ""],
        ["close-up detail, shallow depth of field, warm light, cinematic", ""],
        ["final wide shot, epic composition, sunset colors, high detail", ""]
      ];
      list = shots.map(function (s) {
        return { prompt: prompt + ", " + s[0], caption: s[1] };
      });
    }
    return list;
  }

  async function fetchBitmap(prompt, index) {
    var url = api() + "/api/image?prompt=" + encodeURIComponent(prompt) +
      "&w=1280&h=720&seed=" + (1000 + index * 77);
    var res = await fetchRetry(url, { signal: controller.signal });
    if (!res.ok) throw new Error("Кадр " + (index + 1) + " не сгенерировался");
    var blob = await res.blob();
    if (typeof createImageBitmap === "function") {
      return await createImageBitmap(blob);
    }
    return await new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = reject;
      img.src = URL.createObjectURL(blob);
    });
  }

  function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
    var words = String(text).split(/\s+/);
    var line = "";
    var lines = [];
    words.forEach(function (w) {
      var test = line ? line + " " + w : w;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = w;
      } else {
        line = test;
      }
    });
    if (line) lines.push(line);
    var startY = y - (lines.length - 1) * lineHeight;
    lines.forEach(function (l, i) {
      ctx.fillText(l, x, startY + i * lineHeight);
    });
  }

  function drawFrame(ctx, img, caption, t, W, H) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, W, H);

    var iw = img.width, ih = img.height;
    var scale = Math.max(W / iw, H / ih) * (1.05 + 0.09 * t);
    var dw = iw * scale, dh = ih * scale;
    var x = (W - dw) / 2 + Math.sin(t * Math.PI) * 16;
    var y = (H - dh) / 2 - t * 12;
    ctx.drawImage(img, x, y, dw, dh);

    var g = ctx.createLinearGradient(0, H * 0.5, 0, H);
    g.addColorStop(0, "rgba(0,0,0,0)");
    g.addColorStop(1, "rgba(0,0,0,0.75)");
    ctx.fillStyle = g;
    ctx.fillRect(0, H * 0.5, W, H * 0.5);

    if (caption) {
      ctx.font = '600 38px -apple-system, "Segoe UI", Roboto, sans-serif';
      ctx.fillStyle = "rgba(255,255,255,0.97)";
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.shadowColor = "rgba(0,0,0,0.85)";
      ctx.shadowBlur = 16;
      wrapText(ctx, caption, W / 2, H - 58, W - 160, 46);
      ctx.shadowBlur = 0;
    }

    var fade = Math.min(1, t * 5, (1 - t) * 5);
    if (fade < 1) {
      ctx.fillStyle = "rgba(0,0,0," + (1 - fade).toFixed(3) + ")";
      ctx.fillRect(0, 0, W, H);
    }
  }

  async function recordVideo(images, scenes) {
    var W = 1280, H = 720, fps = 30, secPerScene = 2.0;
    var canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext("2d");

    if (!window.MediaRecorder) throw new Error("Браузер не умеет записывать видео");
    var mime = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"].filter(function (m) {
      try { return MediaRecorder.isTypeSupported(m); } catch (e) { return false; }
    })[0];
    if (!mime) throw new Error("Браузер не поддерживает запись видео");

    var stream = canvas.captureStream(fps);
    var rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5000000 });
    var chunks = [];
    rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    var stopped = new Promise(function (resolve, reject) {
      rec.onstop = function () { resolve(new Blob(chunks, { type: mime })); };
      rec.onerror = function (e) { reject((e && e.error) || new Error("Ошибка записи")); };
    });

    rec.start(250);
    await new Promise(function (r) { setTimeout(r, 150); });

    var step = 1000 / fps;
    for (var i = 0; i < images.length; i++) {
      var start = performance.now();
      var dur = secPerScene * 1000;
      while (performance.now() - start < dur) {
        if (controller && controller.signal.aborted) {
          try { rec.stop(); } catch (e) {}
          throw new DOMException("Отменено", "AbortError");
        }
        var t = Math.min(1, (performance.now() - start) / dur);
        drawFrame(ctx, images[i], scenes[i].caption, t, W, H);
        await new Promise(function (r) { setTimeout(r, step); });
      }
      drawFrame(ctx, images[i], scenes[i].caption, 1, W, H);
    }

    await new Promise(function (r) { setTimeout(r, 150); });
    rec.stop();

    return await Promise.race([
      stopped,
      new Promise(function (_, reject) {
        setTimeout(function () {
          reject(new Error("Запись не завершилась. Соберите видео ещё раз, не сворачивая вкладку LikeEF."));
        }, 20000);
      })
    ]);
  }

  function waitForVisible(timeoutMs) {
    if (!document.hidden) return Promise.resolve(true);
    return new Promise(function (resolve) {
      var done = function (value) {
        document.removeEventListener("visibilitychange", onChange);
        resolve(value);
      };
      var onChange = function () {
        if (!document.hidden) done(true);
      };
      document.addEventListener("visibilitychange", onChange);
      setTimeout(function () { done(!document.hidden); }, timeoutMs);
    });
  }

  async function runVideo(text) {
    if (busy) return;
    var chat = ensureChat();
    pushMessage(chat, { role: "user", content: text });
    els.thread.appendChild(messageNode(chat.messages[chat.messages.length - 1], chat.messages.length - 1));

    var aiIndex = pushMessage(chat, { role: "assistant", content: "", pending: true, status: "Придумываю кадры" });
    els.thread.appendChild(messageNode(chat.messages[aiIndex], aiIndex));
    scrollToBottom(true);
    setWelcome(false);
    startBusy();

    try {
      var scenes = await planScenes(text);

      setStatus(aiIndex, "Рисую " + scenes.length + " кадров");
      var images = await Promise.all(scenes.map(function (s, i) { return fetchBitmap(s.prompt, i); }));

      if (document.hidden) {
        setStatus(aiIndex, "Откройте вкладку LikeEF, чтобы собрать видео");
        await waitForVisible(30000);
      }
      setStatus(aiIndex, "Собираю видео, не закрывайте вкладку");
      var blob = await recordVideo(images, scenes);
      var url = URL.createObjectURL(blob);

      var msg = chat.messages[aiIndex];
      msg.pending = false;
      msg.content = "";
      msg.video = {
        url: url,
        name: "likeef-video.webm",
        size: blob.size,
        scenes: scenes.map(function (s) { return s.caption; })
      };
      saveChats();
      refresh(aiIndex);
    } catch (e) {
      fail(aiIndex, e);
    } finally {
      endBusy();
    }
  }

  /* ---------- озвучка и песни ---------- */

  function ttsTextFrom(text) {
    return String(text || "")
      .replace(/^(пожалуйста[, ]*)?(озвучь|озвучить|озвучивай|озвуч|проговори|прочитай вслух|скажи голосом|произнеси)\s*/i, "")
      .replace(/^(этот\s+|это\s+)?текст\s*[:—-]?\s*/i, "")
      .trim() || String(text || "").trim();
  }

  async function runTts(text) {
    if (busy) return;
    var chat = ensureChat();
    pushMessage(chat, { role: "user", content: text });
    els.thread.appendChild(messageNode(chat.messages[chat.messages.length - 1], chat.messages.length - 1));
    setWelcome(false);

    var aiIndex = pushMessage(chat, { role: "assistant", content: "", pending: true, status: "Озвучиваю" });
    els.thread.appendChild(messageNode(chat.messages[aiIndex], aiIndex));
    scrollToBottom(true);
    startBusy();

    try {
      var ok = await builderAlive();
      if (!ok) throw new Error("LK Agent не запущен — откройте LikeEF.exe на этом компьютере (значок в трее).");
      var body = ttsTextFrom(text);
      var res = await fetchBuilder("/agent/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: body, lang: /[а-яё]/i.test(body) ? "ru" : "en", voice: settings.voice || "auto" })
      }, 180000);
      var data = await res.json();
      if (!data || !data.ok) throw new Error((data && data.error) || "Озвучка не удалась");
      var blob = base64ToBlob(data.b64, /\.wav$/i.test(data.name) ? "audio/wav" : "audio/mpeg");
      var msg = chat.messages[aiIndex];
      msg.pending = false;
      msg.content = "";
      msg.audio = { url: URL.createObjectURL(blob), name: data.name || "tts.mp3", text: body, size: blob.size };
      saveChats();
      refresh(aiIndex);
    } catch (e) {
      fail(aiIndex, e);
    } finally {
      endBusy();
    }
  }

  function parseSongJson(raw) {
    var s = String(raw || "").trim();
    var a = s.indexOf("{"), b = s.lastIndexOf("}");
    if (a !== -1 && b > a) {
      try {
        var o = JSON.parse(s.slice(a, b + 1));
        if (o && Array.isArray(o.lines) && o.lines.length) {
          return {
            title: String(o.title || "Песня"),
            style: String(o.style || "pop"),
            bpm: Number(o.bpm) || 100,
            lines: o.lines.map(function (x) { return String(x); }).filter(Boolean).slice(0, 24)
          };
        }
      } catch (e) {}
    }
    var jt = s.match(/"title"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    var js = s.match(/"style"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    var jb = s.match(/"bpm"\s*:\s*(\d+)/);
    var jl = s.match(/"lines"\s*:\s*\[([\s\S]*?)\]/);
    if (jl) {
      var rawItems = jl[1].match(/"((?:[^"\\]|\\.)*)"/g) || [];
      var jlines = rawItems.map(function (x) { try { return JSON.parse(x); } catch (e) { return x.slice(1, -1); } })
        .filter(function (x) { return x && String(x).trim().length > 1; }).slice(0, 24);
      if (jlines.length) {
        var jtitle = "Песня";
        if (jt) { try { jtitle = JSON.parse('"' + jt[1] + '"'); } catch (e) { jtitle = jt[1]; } }
        return { title: jtitle, style: js ? js[1].toLowerCase() : "pop", bpm: jb ? Number(jb[1]) : 100, lines: jlines.map(String) };
      }
    }
    var clean = s.replace(/```[a-zа-я]*/gi, "").replace(/\*\*/g, "");
    var lines = clean.split("\n").map(function (l) { return l.replace(/^[\d\-*.)\s«»"]+|[\s«»"]+$/g, "").trim(); })
      .filter(function (l) {
        return l && l.length > 2 &&
          !/^(куплет|припев|bridge|chorus|verse|intro|outro|кода|вступление)\b/i.test(l) &&
          !/^(песня|текст песни|название)\b/i.test(l) &&
          !/^[\[(].*[\])]$/.test(l);
      });
    var title = "Песня";
    var tm = clean.match(/^#+\s*(.+)$/m);
    if (tm) title = tm[1].trim();
    return { title: title, style: "pop", bpm: 100, lines: lines.slice(0, 24) };
  }

  async function runSong(text) {
    if (busy) return;
    var chat = ensureChat();
    pushMessage(chat, { role: "user", content: text });
    els.thread.appendChild(messageNode(chat.messages[chat.messages.length - 1], chat.messages.length - 1));
    setWelcome(false);

    var aiIndex = pushMessage(chat, { role: "assistant", content: "", pending: true, status: "Сочиняю песню" });
    els.thread.appendChild(messageNode(chat.messages[aiIndex], aiIndex));
    scrollToBottom(true);
    startBusy();

    try {
      var ok = await builderAlive();
      if (!ok) throw new Error("LK Agent не запущен — откройте LikeEF.exe на этом компьютере (значок в трее).");
      var res = await fetchRetry(api() + "/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: text, history: [], mode: "song", lang: "auto" }),
        signal: controller.signal
      }, 2);
      if (!res.ok) throw new Error("Сервер ответил " + res.status);
      var data = await res.json();
      var song = parseSongJson(data.answer || "");
      if (!song.lines.length) throw new Error("Не получилось придумать строки песни.");

      var msg = chat.messages[aiIndex];
      msg.status = "Записываю музыку и вокал";
      refresh(aiIndex);

      var r2 = await fetchBuilder("/agent/song", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: song.title, style: song.style, bpm: song.bpm, lines: song.lines,
          lang: /[а-яё]/i.test(song.lines.join(" ")) ? "ru" : "en",
          voice: settings.voice || "auto"
        })
      }, 300000);
      var s2 = await r2.json();
      if (!s2 || !s2.ok) throw new Error((s2 && s2.error) || "Не удалось собрать песню");

      var isWav = /\.wav$/i.test(s2.name || "");
      var blob = base64ToBlob(s2.b64, isWav ? "audio/wav" : "audio/mpeg");
      msg.pending = false;
      msg.content = "";
      msg.audio = {
        url: URL.createObjectURL(blob),
        name: s2.name || "song.mp3",
        title: s2.title || song.title,
        style: s2.style || song.style,
        bpm: s2.bpm || song.bpm,
        lyrics: s2.lyrics || song.lines,
        size: blob.size,
        isSong: true,
        req: text
      };
      saveChats();
      refresh(aiIndex);
    } catch (e) {
      fail(aiIndex, e);
    } finally {
      endBusy();
    }
  }

  /* ---------- отправка ---------- */

  function autoRoute(text) {
    var t = String(text).toLowerCase().replace(/ё/g, "е").trim();

    if (/(что\s+(у\s*меня\s+)?на\s+экране|посмотри\s+на\s+экран|что\s+на\s+скриншоте|опиши\s+экран|что\s+открыто\s+на\s+экране)/.test(t)) return "screen";

    var isQuestion = /^(как|что|почему|зачем|где|когда|кто|какой|какая|какие|сколько|можно ли|объясни|расскажи|опиши|подскажи|покажи|найди|дай)(?![а-яе])/.test(t) || /\?$/.test(t);
    if (isQuestion) return "chat";

    var ask = /(сделай|создай|сгенерируй|напиши|сочини|придумай|запиши|собери|построй|разработай|нарисуй|нарисуйте|спой|озвучь|проговори|прочитай вслух|скажи голосом|произнеси|хочу|давай|можешь|сделаем|сделать|создать|написать|собрать|сгенерировать|сделайте|создайте)/;

    if (/(нарисуй|нарисуйте|нарису|сгенерируй.*(картин|изображен)|картинк[ауеи]|изображени[ея]|постер|иллюстраци[юя])/.test(t) &&
        !/(файл|документ|exe|apk|программ|сайт|страниц|озвуч)/.test(t)) return "image";
    if (/(?:^|[^а-яе])(apk|апк)(?:[^а-яе]|$)|\.apk|(сделай|создай|собери|напиши|разработай).*андроид/.test(t)) return "apk";
    if (/(датапак|datapack)/.test(t) || (/(майнкрафт|minecraft)/.test(t) && ask.test(t) && /(мод|карт|сборк)/.test(t))) return "datapack";
    if (/(?:^|[^а-яе])(батник|bat|cmd|ps1|vbs|скрипт)(?:[^а-яе]|$)|\.bat|\.cmd|\.ps1|\.vbs/.test(t) && !/(exe|apk)/.test(t) && ask.test(t)) return "script";
    if (ask.test(t) && /(?:^|[^а-яе])(exe|\.exe)|собери\s+.*(exe|программу|приложение)|собрать\s+.*exe|скомпилир/.test(t)) return "exe";
    if (/(?:^|[^а-яе])(игр[ауы]|игру|игре|игрой|играть)(?:[^а-яе]|$)/.test(t) && ask.test(t)) return "game";
    if (ask.test(t) && /(?:^|[^а-яе])(видео|ролик|клип)(?:[^а-яе]|$)|анимаци[юя]/.test(t)) return "video";
    if (/(спой|сочини.*(песн|трек|мелоди)|(сделай|создай|сгенерируй|запиши|напиши|придумай|хочу|давай).*(песн|трек|музык)|песн[юя]\s)/.test(t)) return "song";
    if (/(озвуч|проговори|прочитай вслух|скажи голосом|произнеси|голосом (это|текст|скажи))/.test(t)) return "tts";
    if (/(создай файл|сделай файл|файл с|файл:|сгенерируй файл)/.test(t)) return "file";

    var local = /(на пк|на компьютере|в терминале|рабоч(ий|ем|его) стол|скриншот|снимок экрана|который час|сколько времени|в excel|в word|в ворде|excel-файл|word-файл|презентаци[юя]\s+в)/;
    var action = /^(пожалуйста[,\s]+)?(можешь\s+|давай\s+)?(запусти|открой|удали|установи|скачай|загрузи|сохрани|выполни|переименуй|скопируй|перемести|запиши|закрой|включи|выключи|создай папку|сделай папку|создай документ|сделай документ|создай презентацию|сделай презентацию)(?![а-яе])/;
    if (local.test(t) || action.test(t) || /(создай|сделай)\s+(документ|папку|презентацию|ворд|word|excel|pdf)/.test(t)) return "agent";
    return "chat";
  }

  async function ensureAgentAndRun(text) {
    if (await builderAlive()) return runAgentTurn(text, { depth: 0 });
    var chat = ensureChat();
    pushMessage(chat, { role: "user", content: text });
    els.thread.appendChild(messageNode(chat.messages[chat.messages.length - 1], chat.messages.length - 1));
    var idx = pushMessage(chat, { role: "assistant", content: "", error: "Для действий на компьютере откройте LikeEF.exe на этом ПК (значок в трее) — он сразу подключится. Скачать LikeEF: " + BUILDER_DOWNLOAD });
    els.thread.appendChild(messageNode(chat.messages[idx], idx));
    setWelcome(false);
    scrollToBottom(true);
  }

  function setPendingImage(dataUrl, name) {
    pendingImage = dataUrl ? { data: dataUrl, name: name || "изображение" } : null;
    if (pendingImage) pendingFile = null;
    renderAttachPreview();
  }

  function setPendingFile(text, name) {
    pendingFile = text != null ? { text: text, name: name || "файл" } : null;
    if (pendingFile) pendingImage = null;
    renderAttachPreview();
  }

  function renderAttachPreview() {
    var box = els.attachPreview;
    if (!box) return;
    box.innerHTML = "";
    if (!pendingImage && !pendingFile) { box.hidden = true; return; }
    box.hidden = false;
    if (pendingImage) {
      var img = document.createElement("img");
      img.src = pendingImage.data;
      img.alt = pendingImage.name;
      box.appendChild(img);
      box.appendChild(el("span", "attach-preview__name", pendingImage.name + " — можно задать вопрос или отправить как есть"));
      var rm = el("button", "attach-preview__remove", "✕");
      rm.type = "button";
      rm.title = "Убрать изображение";
      rm.addEventListener("click", function () { setPendingImage(null); els.input.focus(); });
      box.appendChild(rm);
      return;
    }
    box.appendChild(el("span", "attach-preview__file", "▤"));
    var kb = Math.max(1, Math.round(String(pendingFile.text || "").length / 1024));
    box.appendChild(el("span", "attach-preview__name", pendingFile.name + " · ~" + kb + " КБ — можно задать вопрос по файлу"));
    var rm2 = el("button", "attach-preview__remove", "✕");
    rm2.type = "button";
    rm2.title = "Убрать файл";
    rm2.addEventListener("click", function () { setPendingFile(null); els.input.focus(); });
    box.appendChild(rm2);
  }

  function readImageFile(file) {
    if (!file) return;
    if (/^image\//i.test(file.type || "")) {
      if (file.size > 15 * 1024 * 1024) { alert("Изображение больше 15 МБ — выберите поменьше."); return; }
      var reader = new FileReader();
      reader.onload = function () { setPendingImage(String(reader.result || ""), file.name || "изображение"); els.input.focus(); };
      reader.readAsDataURL(file);
      return;
    }
    var name = file.name || "файл";
    var isText = /^text\//i.test(file.type || "") || /\.(txt|md|markdown|csv|tsv|json|js|mjs|cjs|ts|tsx|jsx|py|cs|java|cpp|h|hpp|c|html?|css|xml|yml|yaml|log|bat|cmd|ps1|sh|ini|cfg|conf|env|sql|toml)$/i.test(name);
    if (!isText) { alert("Поддерживаются изображения и текстовые файлы (txt, md, csv, json, код и т.п.)."); return; }
    if (file.size > 2 * 1024 * 1024) { alert("Текстовый файл больше 2 МБ — уменьшите его."); return; }
    var tr = new FileReader();
    tr.onload = function () { setPendingFile(String(tr.result || ""), name); els.input.focus(); };
    tr.readAsText(file);
  }

  function rememberCommand(text) {
    var m = text.match(/^запомни(?:\s*[,:—\-])?\s+(?:что\s+)?([\s\S]+)$/i);
    if (!m || !m[1] || !m[1].trim()) return false;
    var note = m[1].trim().replace(/\s+/g, " ").slice(0, 400);
    var mem = String(settings.memory || "").trim();
    if (mem.indexOf(note) === -1) mem = (mem ? mem + "\n" : "") + "- " + note;
    settings.memory = mem.slice(-3000);
    saveSettings();
    var chat = ensureChat();
    pushMessage(chat, { role: "user", content: text });
    els.thread.appendChild(messageNode(chat.messages[chat.messages.length - 1], chat.messages.length - 1));
    var idx = pushMessage(chat, { role: "assistant", content: "Запомнил: " + note });
    els.thread.appendChild(messageNode(chat.messages[idx], idx));
    setWelcome(false);
    scrollToBottom(true);
    return true;
  }

  async function runVision(text, imageData) {
    var t0 = Date.now();
    var chat = ensureChat();
    pushMessage(chat, { role: "user", content: text || "Опиши изображение", userImage: imageData });
    els.thread.appendChild(messageNode(chat.messages[chat.messages.length - 1], chat.messages.length - 1));

    var aiIndex = pushMessage(chat, { role: "assistant", content: "", pending: true, status: "Смотрю на изображение" });
    var node = messageNode(chat.messages[aiIndex], aiIndex);
    els.thread.appendChild(node);
    scrollToBottom(true);
    setWelcome(false);
    startBusy();

    try {
      var res = await fetchRetry(api() + "/api/vision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: imageData, prompt: text || "Опиши, что изображено на картинке, и ответь на вопрос пользователя." }),
        signal: controller.signal
      });
      var d = await res.json().catch(function () { return {}; });
      if (!res.ok || !d.ok) throw new Error((d && d.error) || "Не удалось распознать изображение");
      var msg = chat.messages[aiIndex];
      msg.pending = false;
      msg.status = "";
      msg.elapsed = Date.now() - t0;
      msg.content = d.text || "Не удалось распознать изображение";
      saveChats();
      refresh(aiIndex);
    } catch (e) {
      var m = chat.messages[aiIndex];
      m.pending = false;
      m.error = friendlyError(e);
      saveChats();
      refresh(aiIndex);
    } finally {
      endBusy();
    }
  }

  async function runScreenVision(text) {
    if (busy) return;
    var t0 = Date.now();
    var chat = ensureChat();
    pushMessage(chat, { role: "user", content: text });
    els.thread.appendChild(messageNode(chat.messages[chat.messages.length - 1], chat.messages.length - 1));

    var aiIndex = pushMessage(chat, { role: "assistant", content: "", pending: true, status: "Делаю снимок экрана" });
    var node = messageNode(chat.messages[aiIndex], aiIndex);
    els.thread.appendChild(node);
    scrollToBottom(true);
    setWelcome(false);
    startBusy();

    try {
      if (!(await builderAlive())) throw new Error("Для снимка экрана нужен LK Agent — откройте LikeEF.exe на компьютере или запустите LK-Builder.exe.");
      var sres = await fetchBuilder("/agent/screen", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }, 30000);
      var sd = await sres.json();
      if (!sd || !sd.ok || !sd.path) throw new Error((sd && sd.error) || "Не удалось сделать снимок экрана");
      var rres = await fetchBuilder("/agent/readb64", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: sd.path }) }, 30000);
      var rd = await rres.json();
      if (!rd || !rd.ok || !rd.b64) throw new Error((rd && rd.error) || "Не удалось прочитать снимок экрана");
      var vres = await fetchRetry(api() + "/api/vision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: "data:image/png;base64," + rd.b64, prompt: text }),
        signal: controller.signal
      });
      var vd = await vres.json().catch(function () { return {}; });
      if (!vres.ok || !vd.ok) throw new Error((vd && vd.error) || "Не удалось распознать экран");
      var msg = chat.messages[aiIndex];
      msg.pending = false;
      msg.status = "";
      msg.elapsed = Date.now() - t0;
      msg.content = vd.text || "Не удалось распознать экран";
      saveChats();
      refresh(aiIndex);
    } catch (e) {
      var m = chat.messages[aiIndex];
      m.pending = false;
      m.error = friendlyError(e);
      saveChats();
      refresh(aiIndex);
    } finally {
      endBusy();
    }
  }

  function send(text, force) {
    text = String(text || "").trim();
    if ((!text && !pendingImage && !pendingFile) || busy) return;

    els.input.value = "";
    autoGrow();

    if (pendingImage) {
      var p = pendingImage;
      setPendingImage(null);
      return runVision(text, p.data);
    }
    var routeText = text;
    if (pendingFile) {
      var pf = pendingFile;
      setPendingFile(null);
      if (!text) text = "Кратко опиши и проанализируй этот файл";
      text = text + "\n\n---\nПрикреплённый файл «" + pf.name + "»:\n```\n" + String(pf.text || "").slice(0, 14000) + "\n```";
    }
    if (!force && rememberCommand(routeText)) return;

    var m = force ? "chat" : ((settings.advanced && mode !== "chat") ? mode : autoRoute(routeText));

    if (m === "image") return runImage(text, false);
    if (m === "video") return runVideo(text);
    if (m === "tts") return runTts(text);
    if (m === "song") return runSong(text);
    if (m === "screen") return runScreenVision(text);
    if (m === "agent") return ensureAgentAndRun(text);
    return runChat(text, m, settings.advanced ? (settings.lang || "auto") : "auto");
  }

  function startBusy() {
    busy = true;
    controller = new AbortController();
    els.send.disabled = true;
    els.stop.hidden = false;
  }

  function endBusy() {
    busy = false;
    controller = null;
    els.send.disabled = false;
    els.stop.hidden = true;
  }

  /* ---------- артефакт ---------- */

  function openArtifact(code, name) {
    artifact.code = code;
    artifact.name = name || "артефакт";
    els.artifact.hidden = false;
    els.artifactTitle.textContent = artifact.name;
    renderArtifact(artifact.tab);
  }

  function renderArtifact(tab) {
    artifact.tab = tab;
    Array.prototype.forEach.call(els.artifactTabs.querySelectorAll("button"), function (b) {
      b.classList.toggle("is-active", b.getAttribute("data-art") === tab);
    });

    els.artifactBody.innerHTML = "";
    if (tab === "preview") {
      var iframe = document.createElement("iframe");
      iframe.setAttribute("sandbox", "allow-scripts allow-modals allow-popups allow-pointer-lock allow-forms");
      iframe.srcdoc = artifact.code;
      els.artifactBody.appendChild(iframe);
    } else {
      var pre = el("pre", "artifact-code", artifact.code);
      els.artifactBody.appendChild(pre);
    }
  }

  function closeArtifact() {
    els.artifact.hidden = true;
    els.artifact.classList.remove("is-full");
    els.artifactBody.innerHTML = "";
  }

  /* ---------- утилиты ---------- */

  function download(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename || "file";
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      a.remove();
    }, 1500);
  }

  function copyText(text, btn) {
    var done = function () {
      if (!btn) return;
      var old = btn.textContent;
      btn.textContent = "Скопировано";
      setTimeout(function () { btn.textContent = old; }, 1200);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(function () { fallbackCopy(text, done); });
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, done) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); done(); } catch (e) {}
    ta.remove();
  }

  /* ---------- интерфейс ---------- */

  function renderChatList() {
    els.chats.innerHTML = "";
    var q = String(chatFilter || "").trim().toLowerCase();
    function match(c) {
      if (!q) return true;
      if (String(c.title || "").toLowerCase().indexOf(q) !== -1) return true;
      return (c.messages || []).some(function (m) {
        return m.role !== "tool" && String(m.content || "").toLowerCase().indexOf(q) !== -1;
      });
    }
    var visible = chats.filter(match);
    if (!visible.length) {
      els.chats.appendChild(el("div", "chats-empty", q ? "Ничего не найдено" : "Пока пусто"));
      return;
    }
    var pinned = visible.filter(function (c) { return !!c.pinned; });
    var regular = visible.filter(function (c) { return !c.pinned; });

    function addSection(label, list, withPlus) {
      if (!list.length && !withPlus) return;
      var head = el("div", "side-label");
      head.appendChild(el("span", null, label));
      if (withPlus) {
        var plus = el("button", "side-label__add", "＋");
        plus.type = "button";
        plus.title = "Новый чат";
        plus.addEventListener("click", newChat);
        head.appendChild(plus);
      }
      els.chats.appendChild(head);
      list.forEach(function (c) {
        var item = el("div", "chat-item" + (c.id === activeId ? " is-active" : ""));
        item.setAttribute("role", "button");
        item.tabIndex = 0;
        item.appendChild(el("span", "chat-item__title", c.title || "Новый чат"));

        var pin = el("button", "chat-item__pin" + (c.pinned ? " is-on" : ""), c.pinned ? "★" : "☆");
        pin.type = "button";
        pin.title = c.pinned ? "Открепить" : "Закрепить";
        pin.addEventListener("click", function (ev) {
          ev.stopPropagation();
          c.pinned = !c.pinned;
          saveChats();
          renderChatList();
        });
        item.appendChild(pin);

        var del = el("button", "chat-item__del", "✕");
        del.type = "button";
        del.title = "Удалить";
        del.addEventListener("click", function (ev) {
          ev.stopPropagation();
          removeChat(c.id);
        });
        item.appendChild(del);

        item.addEventListener("click", function () {
          activeId = c.id;
          els.sidebar.classList.remove("is-open");
          renderChatList();
          renderThread();
        });
        item.addEventListener("keydown", function (ev) {
          if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); item.click(); }
        });

        els.chats.appendChild(item);
      });
    }

    addSection("Закреплённые", pinned, false);
    addSection("Чаты", regular, true);
  }
  function removeChat(id) {
    chats = chats.filter(function (c) { return c.id !== id; });
    if (!chats.length) {
      activeId = null;
    } else if (activeId === id) {
      activeId = chats[0].id;
    }
    saveChats();
    renderChatList();
    renderThread();
  }

  function newChat() {
    if (busy) return;
    var chat = { id: uid(), title: "Новый чат", createdAt: Date.now(), messages: [] };
    chats.unshift(chat);
    activeId = chat.id;
    saveChats();
    renderChatList();
    renderThread();
    els.sidebar.classList.remove("is-open");
    els.input.focus();
  }

  function setMode(next) {
    mode = next;
    Array.prototype.forEach.call(els.modes.querySelectorAll(".mode"), function (b) {
      b.classList.toggle("is-active", b.getAttribute("data-mode") === mode);
    });
    var ph = {
      chat: "Напишите запрос…",
      image: "Опишите картинку…",
      game: "Какую игру сделать?",
      file: "Какой файл создать?",
      video: "О чём видео?",
      song: "Опишите песню: тема, настроение, стиль…",
      tts: "Какой текст озвучить?",
      agent: "Что сделать на компьютере?",
      exe: "Опишите программу, которую собрать в EXE…"
    };
    els.input.placeholder = ph[mode] || "Напишите запрос…";
  }

  function autoGrow() {
    var t = els.input;
    t.style.height = "auto";
    t.style.height = Math.min(180, t.scrollHeight) + "px";
  }

  function setConn(ok, text) {
    els.conn.classList.toggle("is-ok", !!ok);
    els.conn.classList.toggle("is-err", !ok);
    els.connText.textContent = text;
  }

  function populateModelSelect(list) {
    var sel = $("#model-select");
    if (!sel) return;
    var cur = settings.model || "auto";
    sel.innerHTML = "";
    var auto = document.createElement("option");
    auto.value = "auto";
    auto.textContent = "Авто (GPT-OSS 120B + все встроенные)";
    sel.appendChild(auto);
    (list || []).forEach(function (mm) {
      var o = document.createElement("option");
      o.value = mm.id;
      o.textContent = mm.label || mm.id;
      sel.appendChild(o);
    });
    sel.value = cur;
    if (!sel.value) { sel.value = "auto"; settings.model = "auto"; saveSettings(); }
  }

  function prettyModel(m) {
    m = String(m || "");
    if (/gpt-oss/i.test(m)) return "GPT-OSS 120B";
    if (/llama-4/i.test(m)) return "Llama 4";
    if (/llama-3/i.test(m)) return "Llama 3";
    if (/qwen/i.test(m)) return "Qwen";
    if (/gemini/i.test(m)) return "Gemini";
    return "ИИ";
  }

  function checkApi() {
    return fetchRetry(api() + "/api/health")
      .then(function (r) { return r.json(); })
      .then(function (d) {
        setConn(true, prettyModel(d.model));
        if (els.modelBadge) els.modelBadge.textContent = prettyModel(d.smartModel || d.model);
        populateModelSelect(d.models || []);
        return d;
      })
      .catch(function () {
        setConn(false, "нет связи");
        throw new Error("Сервер недоступен");
      });
  }

  /* ---------- события ---------- */

  els.lang.value = settings.lang || "auto";
  els.lang.addEventListener("change", function () {
    settings.lang = els.lang.value;
    saveSettings();
  });

  function applyAdvanced() {
    els.composerTop.hidden = !settings.advanced;
    if (els.advToggle) els.advToggle.checked = !!settings.advanced;
    if (!settings.advanced && mode !== "chat") setMode("chat");
  }

  if (els.advToggle) {
    els.advToggle.addEventListener("change", function () {
      settings.advanced = els.advToggle.checked;
      saveSettings();
      applyAdvanced();
    });
  }
  function syncAutonomy() {
    if (els.autoToggle) els.autoToggle.checked = !!settings.autonomy;
    if (els.allowAll) els.allowAll.checked = !!settings.autonomy;
  }
  if (els.autoToggle) {
    els.autoToggle.addEventListener("change", function () {
      settings.autonomy = els.autoToggle.checked;
      saveSettings();
      syncAutonomy();
    });
  }
  if (els.allowAll) {
    els.allowAll.addEventListener("change", function () {
      settings.autonomy = els.allowAll.checked;
      saveSettings();
      syncAutonomy();
    });
  }
  function cloudPanelUrl() { return String(settings.cloudPanel || "").trim().replace(/\/+$/, ""); }
  function cloudDesktopUrl() {
    var u = cloudPanelUrl();
    if (!u) return "";
    return u.replace(/-8080(\.app\.github\.dev.*)$/i, "-3000$1");
  }
  function syncCloud() {
    var panel = cloudPanelUrl();
    var link = $("#cloud-link");
    if (link) link.href = panel || CLOUD_HOME;
    var oc = $("#open-cloud");
    if (oc) oc.disabled = false;
    var od = $("#open-cloud-desktop");
    if (od) od.href = cloudDesktopUrl() || CLOUD_HOME;
    if ($("#cloud-panel")) $("#cloud-panel").value = settings.cloudPanel || "";
    if ($("#cloud-agent-toggle")) $("#cloud-agent-toggle").checked = !!settings.useCloudAgent;
    if ($("#agent-token")) $("#agent-token").value = settings.agentToken || "";
  }
  if ($("#cloud-panel")) {
    $("#cloud-panel").addEventListener("change", function () {
      settings.cloudPanel = $("#cloud-panel").value.trim();
      saveSettings();
      syncCloud();
    });
  }
  if ($("#cloud-agent-toggle")) {
    $("#cloud-agent-toggle").addEventListener("change", function () {
      settings.useCloudAgent = $("#cloud-agent-toggle").checked;
      saveSettings();
    });
  }
  if ($("#agent-token")) {
    $("#agent-token").addEventListener("change", function () {
      settings.agentToken = $("#agent-token").value.trim();
      saveSettings();
    });
  }
  if ($("#model-select")) {
    $("#model-select").addEventListener("change", function () {
      settings.model = $("#model-select").value || "auto";
      saveSettings();
    });
  }
  if ($("#open-cloud")) {
    $("#open-cloud").addEventListener("click", function () {
      window.open(cloudPanelUrl() || CLOUD_HOME, "_blank", "noopener");
    });
  }
  if ($("#open-cloud-desktop")) {
    $("#open-cloud-desktop").addEventListener("click", function (e) {
      if (!cloudDesktopUrl()) return;
      e.preventDefault();
      window.open(cloudDesktopUrl(), "_blank", "noopener");
    });
  }
  if ($("#search-toggle")) {
    $("#search-toggle").addEventListener("click", function () {
      var box = $("#side-search");
      if (!box) return;
      box.hidden = !box.hidden;
      if (!box.hidden) { var inp = $("#chat-search"); if (inp) inp.focus(); }
      else { chatFilter = ""; if ($("#chat-search")) $("#chat-search").value = ""; renderChatList(); }
    });
  }
  if ($("#chat-search")) {
    $("#chat-search").addEventListener("input", function () {
      chatFilter = $("#chat-search").value || "";
      renderChatList();
    });
  }
  if ($("#voice-select")) {
    $("#voice-select").addEventListener("change", function () {
      if ($("#voice-custom")) $("#voice-custom").value = "";
      settings.voice = $("#voice-select").value || "auto";
      saveSettings();
    });
  }
  if ($("#voice-custom")) {
    $("#voice-custom").addEventListener("change", function () {
      var v = $("#voice-custom").value.trim();
      if (v) settings.voice = v;
      else settings.voice = ($("#voice-select") && $("#voice-select").value) || "auto";
      saveSettings();
    });
  }
  if ($("#memory-text")) {
    var saveMemory = function () { settings.memory = $("#memory-text").value.trim().slice(-3000); saveSettings(); };
    $("#memory-text").addEventListener("change", saveMemory);
    $("#memory-text").addEventListener("blur", saveMemory);
  }
  if ($("#web-toggle")) {
    $("#web-toggle").addEventListener("change", function () { settings.web = $("#web-toggle").checked; saveSettings(); });
  }
  if (els.attachBtn && els.attachInput) {
    els.attachBtn.addEventListener("click", function () { els.attachInput.click(); });
    els.attachInput.addEventListener("change", function () {
      var f = els.attachInput.files && els.attachInput.files[0];
      els.attachInput.value = "";
      if (f) readImageFile(f);
    });
  }
  els.input.addEventListener("paste", function (e) {
    var items = e.clipboardData && e.clipboardData.items;
    if (!items) return;
    for (var i = 0; i < items.length; i++) {
      if (items[i].type && /^image\//.test(items[i].type)) {
        var f = items[i].getAsFile();
        if (f) { e.preventDefault(); readImageFile(f); }
        break;
      }
    }
  });
  var composerForm = $("#composer");
  if (composerForm) {
    composerForm.addEventListener("dragover", function (e) {
      if (e.dataTransfer && /\bFiles\b/.test(String(e.dataTransfer.types || ""))) e.preventDefault();
    });
    composerForm.addEventListener("drop", function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) { e.preventDefault(); readImageFile(f); }
    });
  }
  applyAdvanced();
  syncAutonomy();
  syncCloud();

  els.input.addEventListener("input", autoGrow);

  els.input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send(els.input.value);
    }
  });

  $("#composer").addEventListener("submit", function (e) {
    e.preventDefault();
    send(els.input.value);
  });

  els.stop.addEventListener("click", function () {
    if (controller) controller.abort();
  });

  els.modes.addEventListener("click", function (e) {
    var b = e.target.closest(".mode");
    if (b) setMode(b.getAttribute("data-mode"));
  });

  els.welcome.addEventListener("click", function (e) {
    var b = e.target.closest(".sug");
    if (!b) return;
    setMode(b.getAttribute("data-mode") || "chat");
    send(b.getAttribute("data-prompt") || "");
  });

  $("#new-chat").addEventListener("click", newChat);

  $("#sidebar-open").addEventListener("click", function () {
    els.sidebar.classList.add("is-open");
  });

  $("#sidebar-close").addEventListener("click", function () {
    els.sidebar.classList.remove("is-open");
  });

  els.artifactTabs.addEventListener("click", function (e) {
    var b = e.target.closest("button");
    if (b) renderArtifact(b.getAttribute("data-art"));
  });

  $("#artifact-close").addEventListener("click", closeArtifact);
  $("#artifact-full").addEventListener("click", function () {
    els.artifact.classList.toggle("is-full");
    if (artifact.tab === "preview") renderArtifact("preview");
  });
  $("#artifact-download").addEventListener("click", function () {
    download(new Blob([artifact.code], { type: "text/plain;charset=utf-8" }), artifact.name);
  });

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !els.artifact.hidden) closeArtifact();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "k" || e.key === "K")) { e.preventDefault(); newChat(); }
  });

  function exportChat() {
    var chat = getChat();
    if (!chat) return;
    var lines = ["# " + (chat.title || "Чат") + "", ""];
    chat.messages.forEach(function (m) {
      lines.push(m.role === "user" ? "**Вы:**" : "**LikeEF:**");
      lines.push(m.content || "");
      if (m.image && m.image.prompt) lines.push("_Картинка: " + m.image.prompt + "_");
      if (m.video && m.video.scenes) lines.push("_Видео: " + m.video.scenes.join("; ") + "_");
      if (m.build && m.build.state === "done") lines.push("_Собран файл: " + m.build.name + "_");
      lines.push("");
    });
    var name = String(chat.title || "chat").replace(/[^\w\- ]+/g, "").trim().slice(0, 30) || "chat";
    download(new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" }), name + ".md");
  }

  /* ---------- настройки ---------- */

  var dlg = $("#settings");

  $("#settings-open").addEventListener("click", function () {
    $("#api-url").value = api();
    $("#api-status").textContent = "";
    if ($("#adv-toggle")) $("#adv-toggle").checked = !!settings.advanced;
    if ($("#auto-toggle")) $("#auto-toggle").checked = !!settings.autonomy;
    if ($("#memory-text")) $("#memory-text").value = settings.memory || "";
    if ($("#cloud-panel")) $("#cloud-panel").value = settings.cloudPanel || "";
    syncCloud();
    syncAutonomy();
    if ($("#web-toggle")) $("#web-toggle").checked = settings.web !== false;
    if ($("#voice-select")) {
      var vcur = settings.voice || "auto";
      var known = false;
      for (var vi = 0; vi < $("#voice-select").options.length; vi++) if ($("#voice-select").options[vi].value === vcur) known = true;
      $("#voice-select").value = known ? vcur : "auto";
      if ($("#voice-custom")) $("#voice-custom").value = known ? "" : vcur;
    }
    $("#builder-url").value = builderUrl();
    $("#builder-status").textContent = "";
    $("#builder-info").textContent = "";
    fetchBuilder("/health", {}, 2500).then(function (r) { return r.json(); }).then(function (d) {
      $("#builder-info").textContent = "LK Agent " + (d.version || "") + ": .NET " + (d.dotnet || "—") +
        " · Python " + (d.python || "—") + " · Java " + (d.java || "—");
    }).catch(function () {
      $("#builder-info").textContent = "LK Agent не запущен — команды на компьютере и сборка EXE будут недоступны.";
    });
    dlg.showModal();
  });

  $("#check-builder").addEventListener("click", function () {
    settings.builderUrl = $("#builder-url").value.trim() || BUILDER_DEFAULT;
    saveSettings();
    $("#builder-status").textContent = "Проверяю…";
    fetchBuilder("/health", {}, 3000).then(function (r) { return r.json(); }).then(function (d) {
      $("#builder-status").textContent = "LK Agent " + (d.version || "") + " на связи";
      $("#builder-info").textContent = "Доступно: .NET " + (d.dotnet || "—") +
        " · Python " + (d.python || "—") +
        " · PyInstaller " + (d.pyinstaller || "—") +
        " · Java " + (d.java || "—");
    }).catch(function () {
      $("#builder-status").textContent = "LK Agent не запущен";
    });
  });

  $("#check-api").addEventListener("click", function () {
    settings.apiUrl = $("#api-url").value.trim() || FALLBACK_API;
    saveSettings();
    $("#api-status").textContent = "Проверяю…";
    checkApi().then(function (d) {
      $("#api-status").textContent = "Связь есть, модель " + (d.model || "ИИ");
    }).catch(function () {
      $("#api-status").textContent = "Сервер не отвечает";
    });
  });

  $("#export-chat").addEventListener("click", exportChat);

  $("#clear-all").addEventListener("click", function () {
    chats = [];
    activeId = null;
    saveChats();
    renderChatList();
    renderThread();
    dlg.close();
  });

  /* ---------- старт ---------- */

  if (!chats.length) {
    chats = [{ id: uid(), title: "Новый чат", createdAt: Date.now(), messages: [] }];
    activeId = chats[0].id;
  }
  if (!getChat()) activeId = chats[0].id;

  renderChatList();
  renderThread();
  setMode("chat");
  checkApi().catch(function () {});
})();
























