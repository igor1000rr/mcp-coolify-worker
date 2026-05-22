# mcp-coolify-worker

MCP-сервер для управления Coolify через Cursor (или Claude.ai web).
Крутится на Cloudflare Workers, защищён Bearer-токеном.

## Возможности — 60+ тулзов

### General
- `get_version` — версия Coolify
- `healthcheck` — health-эндпоинт API
- `server_health` — ping самого Coolify-хоста
- `enable_api` / `disable_api` — root-операции
- `list_resources` — все ресурсы (apps/db/services) в одном списке

### Teams
- `list_teams`, `get_team`, `get_team_members`
- `get_current_team`, `get_current_team_members`

### Servers
- `list_servers`, `get_server`, `server_resources`, `server_domains`, `validate_server`
- `create_server`, `update_server`, `delete_server`

### Projects
- `list_projects`, `get_project`, `get_project_environment`
- `create_project`, `update_project`, `delete_project`

### Private Keys (SSH)
- `list_private_keys`, `get_private_key`
- `create_private_key`, `update_private_key`, `delete_private_key`

### Applications
- `list_applications`, `get_application`
- `start_application`, `stop_application`, `restart_application`
- `deploy_application`, `deploy_by_tag`
- `update_application`, `delete_application`
- `create_application` — один тул для всех 6 источников (public/private-deploy-key/private-github-app/dockerfile/dockerimage/dockercompose)

### Application Envs
- `list_application_envs`
- `create_application_env`, `update_application_env`
- `update_application_envs_bulk` — батч обновление
- `delete_application_env`

### Services
- `list_services`, `get_service`
- `start_service`, `stop_service`, `restart_service`
- `create_service`, `delete_service`

### Databases
- `list_databases`, `get_database`
- `start_database`, `stop_database`, `restart_database`
- `update_database`, `delete_database`
- `create_database` — один тул для 8 типов (postgresql/mysql/mariadb/mongodb/redis/keydb/dragonfly/clickhouse)

### Deployments
- `list_deployments`, `get_deployment`

### Generic fallback
- `coolify_api_call` — любой endpoint API с произвольным методом/body/query (для новых эндпоинтов которые появятся в Coolify)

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

```bash
# URL Coolify (без /api/v1)
npx wrangler secret put COOLIFY_BASE_URL
# → https://coolify.vibecoding.by

# API-токен из Coolify → Keys & Tokens (Read+Write+Deploy)
npx wrangler secret put COOLIFY_TOKEN

# Bearer для защиты самого воркера — сгенерируй:
openssl rand -hex 32
npx wrangler secret put MCP_AUTH_TOKEN
```

### 4. Деплой

```bash
npx wrangler deploy
```

Получишь URL `https://mcp-coolify-worker.<твой-cf-subdomain>.workers.dev`.

## Подключение в Cursor

`~/.cursor/mcp.json`:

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

Перезапусти Cursor.

## Проверка

```bash
curl https://mcp-coolify-worker.<sub>.workers.dev/healthz
# → {"ok":true,"service":"mcp-coolify-worker","version":"2.0.0"}
```

## Примеры запросов в Cursor

- «покажи все приложения в Coolify» → `list_applications`
- «создай постгре для проекта X на сервере Y» → `create_database(engine: postgresql, params)`
- «задеплой nit-builder с force rebuild» → `deploy_application(uuid, force: true)`
- «обнови переменную API_KEY в amina-bot» → `update_application_env`
- «обнови сразу 5 переменных в crm-platform» → `update_application_envs_bulk`
- «создай приложение из публичного репо» → `create_application(source: public, params)`
- «валидируй сервер 45.135.234.145» → сначала `list_servers`, потом `validate_server(uuid)`
- «что есть нового в API версии N?» → `coolify_api_call` (для любых новых эндпоинтов без передеплоя воркера)

## Подводные камни

- **IP-allowlist** в Coolify Settings → Security оборвёт запросы от Cloudflare Workers (их IP различные в edge-сети). Либо выключи, либо добавь диапазоны: https://www.cloudflare.com/ips/
- **`/applications/{uuid}/start|stop|restart`** — GET, не POST. Это особенность Coolify, в воркере уже учтено.
- **`/deploy?uuid=X&force=Y`** — POST (хотя GET тоже работает по доке). Используем POST.
- **API-токен Coolify** бывает Read-only или Read+Write. Для деплоев нужен второй с правом Deploy.
- **Coolify v4 beta может менять API** между версиями. Если что-то перестало работать — используй `coolify_api_call` с новым путём, потом исправим.

## Обновление

```bash
git pull
npx wrangler deploy
```

Cursor сам переподключится к новому коду — перезапуск не нужен.
