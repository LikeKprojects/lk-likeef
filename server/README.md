# LikeEF API — серверная прослойка

Cloudflare Worker, который прячет ключи провайдеров и раздаёт модель многим пользователям.

```
браузер → https://likeef-api.<аккаунт>.workers.dev/api/chat → провайдер
```

Ключи лежат в переменных окружения воркера. Браузер их не видит.

## Цепочка провайдеров

| Порядок | Провайдер | Ключ | Бесплатный лимит |
|---|---|---|---|
| 1 | Google Gemini | `GEMINI_API_KEY` | бесплатный тариф, ограничение по запросам в минуту и в день |
| 2 | OpenRouter | `OPENROUTER_API_KEY` | модели с суффиксом `:free`, лимит запросов |
| 3 | Pollinations | не нужен | 100 ответов в день на IP |
| 4 | Cloudflare Workers AI | не нужен | ~10 000 «нейронов» в день |
| 5 | Groq | `GROQ_API_KEY` | бесплатный тариф с ограничением по минутам |
| 6 | GigaChat | `GIGACHAT_AUTH_KEY` | стартовые токены на пробный период |

Если провайдер ответил ошибкой или упёрся в лимит, запрос автоматически уходит следующему.
Порядок меняется переменной `PROVIDER_ORDER`.

## Развёртывание

Нужен аккаунт Cloudflare и Node.js 18+.

```bash
cd likeef-site/server
npx wrangler login          # откроется браузер, войдите в Cloudflare
npx wrangler deploy
```

После деплоя в консоли появится адрес вида
`https://likeef-api.<ваш-аккаунт>.workers.dev` — его нужно вставить в LikeEF,
вкладка «Чат», поле «Адрес сервера LikeEF».

Проверка:

```bash
curl https://likeef-api.<аккаунт>.workers.dev/api/health
```

Ответ покажет, какие провайдеры подключены.

## Ключи (по желанию)

Workers AI работает без ключа — этого достаточно для старта.

```bash
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GIGACHAT_AUTH_KEY
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put OPENROUTER_API_KEY
```

**Gemini** — `aistudio.google.com` → «Get API key» → создать ключ. Бесплатно, без карты;
лимит считается по минутам и суткам. Модель задаётся переменной `GEMINI_MODEL`.

**GigaChat** — кабинет `developers.sber.ru` → проект → «GigaChat API» → кнопка
«Получить ключ». Кабинет выдаёт строку `Authorization` (это base64 от пары
Client ID и Client secret). Её и нужно положить в `GIGACHAT_AUTH_KEY` — целиком,
без слова `Basic`. Альтернатива: два секрета `GIGACHAT_CLIENT_ID` и
`GIGACHAT_CLIENT_SECRET`, тогда воркер соберёт Basic-заголовок сам.

Область доступа задаётся `GIGACHAT_SCOPE`: `GIGACHAT_API_PERS` — физическим лицам,
`GIGACHAT_API_B2B` / `GIGACHAT_API_CORP` — юридическим.

Ключ Groq: console.groq.com → API Keys.
Ключ OpenRouter: openrouter.ai → Keys. Для бесплатных моделей нужен аккаунт; часть моделей
доступна без пополнения, но с жёстким лимитом запросов.

## Лимиты на посетителя

Чтобы один человек не израсходовал дневной лимит, включите хранилище:

```bash
npx wrangler kv namespace create RATE_LIMIT
```

Команда выведет `id`. Вставьте его в `wrangler.toml`, раскомментировав блок:

```toml
[[kv_namespaces]]
binding = "RATE_LIMIT"
id = "<id>"
```

`RATE_LIMIT_PER_HOUR` в `wrangler.toml` задаёт число запросов в час с одного IP.
Без KV лимит работает только в памяти одного экземпляра воркера — это ненадёжно,
но лучше, чем ничего.

## Переменные

| Переменная | Назначение | По умолчанию |
|---|---|---|
| `ALLOWED_ORIGINS` | домены сайта через запятую | `https://likekprojects.github.io` |
| `RATE_LIMIT_PER_HOUR` | запросов в час с IP | `20` |
| `PROVIDER_ORDER` | порядок провайдеров | `gemini,openrouter,pollinations,cloudflare,groq,gigachat` |
| `GEMINI_MODEL` | модель Gemini | `gemini-2.5-flash` |
| `AI_MODEL` | модель Workers AI | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |
| `GIGACHAT_MODEL` | модель GigaChat | `GigaChat` |
| `GIGACHAT_SCOPE` | тип доступа GigaChat | `GIGACHAT_API_PERS` |
| `GROQ_MODEL` | модель Groq | `llama-3.3-70b-versatile` |
| `OPENROUTER_MODEL` | модель OpenRouter | `meta-llama/llama-3.3-70b-instruct:free` |

## Что важно понимать

- **Бесплатно ≠ безлимитно.** У каждого провайдера свой потолок; при наплыве пользователей
  запросы начнут падать с ошибкой 429. Лечится платным тарифом или своей моделью на VPS.
- **Качество.** Бесплатные модели слабее платных: короче ответы, хуже русский, чаще ошибки.
- **Данные.** Текст уходит провайдеру. Это нужно отразить в политике конфиденциальности,
  если сервис публичный.
- **CORS.** Разрешён только домен из `ALLOWED_ORIGINS`. Для локальной проверки добавьте
  `http://localhost:8000`.
- **Стоимость.** Workers AI на бесплатном тарифе ограничен; при превышении Cloudflare
  вернёт ошибку, а не счёт, но лимит лучше держать под контролем.

## Проверка запроса

```bash
curl -X POST https://likeef-api.<аккаунт>.workers.dev/api/chat \
  -H "Content-Type: application/json" \
  -d '{"prompt":"Привет! Кто ты?","context":""}'
```

Ожидаемый ответ:

```json
{ "answer": "...", "provider": "cloudflare:@cf/meta/llama-3.1-8b-instruct" }
```
