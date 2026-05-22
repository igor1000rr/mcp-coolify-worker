# mcp-coolify-worker

MCP-сервер для управления Coolify через Cursor (или Claude.ai web).
Крутится на Cloudflare Workers, защищён Bearer-токеном.

## Возможности (26 тулзов)

- **Servers:** `list_servers`, `get_server`, `server_resources`
- **Projects:** `list_projects`, `get_project`
- **Applications:** `list_applications`, `get_application`, `start_application`, `stop_application`, `restart_application`, `deploy_application`
- **Envs:** `list_application_envs`, `create_application_env`, `update_application_env`, `delete_application_env`
- **Services:** `list_services`, `get_service`, `start_service`, `stop_service`, `restart_service`
- **Databases:** `list_databases`, `get_database`, `start_database`, `stop_database`, `restart_database`
- **Deployments:** `list_deployments`, `get_deployment`
- **Misc:** `health_check`, `list_teams`, `list_private_keys`

## Деплой

### 1. Установка

```bash
git clone https://github.com/igor1000rr/mcp-coolify-worker.git
cd mcp-coolify-worker
npm install
```

### 2. Логин в Cloudflare

```bash
npx wrangler login
```

### 3. Секреты

Нужны три секрета. Сгенерируй `MCP_AUTH_TOKEN` сам (любая длинная случайная строка — это пароль, который Cursor будет слать в Worker):

```bash
# URL Coolify (без /api/v1, тот добавляется автоматически)
npx wrangler secret put COOLIFY_BASE_URL
# → введи: https://coolify.vibecoding.by

# API-токен из Coolify → Keys & Tokens → Create new
npx wrangler secret put COOLIFY_TOKEN
# → введи: токен Coolify

# Свой Bearer для защиты воркера (придумай длинную случайную строку)
npx wrangler secret put MCP_AUTH_TOKEN
# → введи: например `openssl rand -hex 32`
```

### 4. Деплой

```bash
npx wrangler deploy
```

Получишь URL вида `https://mcp-coolify-worker.<твой-cf-subdomain>.workers.dev`.

## Подключение в Cursor

Открой Cursor → Settings → MCP → Add new MCP server.

Или отредактируй `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "coolify": {
      "url": "https://mcp-coolify-worker.<твой-cf-subdomain>.workers.dev/sse",
      "headers": {
        "Authorization": "Bearer <твой MCP_AUTH_TOKEN>"
      }
    }
  }
}
```

Перезапусти Cursor — в списке MCP servers появится `coolify` с зелёным статусом.

## Проверка

```bash
# Worker отвечает?
curl https://mcp-coolify-worker.<sub>.workers.dev/healthz
# → {"ok":true,"service":"mcp-coolify-worker"}

# Bearer работает?
curl -H "Authorization: Bearer <MCP_AUTH_TOKEN>" \
     https://mcp-coolify-worker.<sub>.workers.dev/sse
# → SSE stream (если 401 — токен неверный)
```

В Cursor запроси что-то типа: «покажи список приложений в Coolify» — должен использовать tool `list_applications`.

## Подводный камень

Если Coolify настроен с IP-allowlist (Settings → Security), нужно добавить диапазоны Cloudflare Workers в whitelist — иначе будет `{"success":true,"message":"You are not allowed to access the API."}`. Список IP: https://www.cloudflare.com/ips/.

Если всё совсем грустно — можно временно отключить IP-allowlist в Coolify, проверить что MCP работает, потом разобраться с IP.

## Обновление

Правишь `src/index.ts`, потом:

```bash
npx wrangler deploy
```

В Cursor перезапуска не нужно — он сам переподключится к новому коду.
