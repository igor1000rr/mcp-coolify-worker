/**
 * MCP-сервер для Coolify на Cloudflare Workers.
 *
 * Транспорт: SSE (/sse) и Streamable HTTP (/mcp). Cursor подключается
 * по любому из них — обычно /sse стабильнее, проверено на mcp-gh-worker.
 *
 * Авторизация:
 *  - Сам Worker защищён Bearer-токеном (MCP_AUTH_TOKEN). Cursor шлёт его
 *    в Authorization header: "Bearer <token>".
 *  - Worker ходит на Coolify с COOLIFY_TOKEN (Bearer) на COOLIFY_BASE_URL.
 *
 * Coolify API префикс: <BASE_URL>/api/v1/*
 * Документация: https://coolify.io/docs/api-reference
 *
 * Набор тулзов: 60+ покрывает все endpoints документированного API
 * (general/teams/servers/projects/keys/applications/databases/services/
 * deployments/resources) + общий fallback `coolify_api_call`.
 */

import { McpAgent } from "agents/mcp";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Hono } from "hono";
import { z } from "zod";

interface Env {
  COOLIFY_BASE_URL: string;
  COOLIFY_TOKEN: string;
  MCP_AUTH_TOKEN: string;
  MCP_OBJECT: DurableObjectNamespace;
}

/* ============================================================================ */
/*  Coolify MCP — Durable Object                                                */
/* ============================================================================ */

export class CoolifyMCP extends McpAgent<Env> {
  server = new McpServer({
    name: "coolify",
    version: "2.0.0",
  });

  /** Общий хелпер для Coolify REST. */
  private async call(
    path: string,
    init: RequestInit = {},
  ): Promise<{ ok: boolean; data?: unknown; error?: string; status?: number }> {
    const base = (this.env.COOLIFY_BASE_URL || "").replace(/\/$/, "");
    if (!base) return { ok: false, error: "COOLIFY_BASE_URL не задан" };
    const url = `${base}/api/v1${path}`;
    try {
      const res = await fetch(url, {
        ...init,
        headers: {
          Authorization: `Bearer ${this.env.COOLIFY_TOKEN}`,
          Accept: "application/json",
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...(init.headers || {}),
        },
      });
      const text = await res.text();
      let data: unknown = text;
      try { data = JSON.parse(text); } catch { /* not JSON, keep text */ }
      if (!res.ok) {
        return { ok: false, error: typeof data === "string" ? data : JSON.stringify(data), status: res.status };
      }
      return { ok: true, data, status: res.status };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  private ok(data: unknown) {
    return {
      content: [
        { type: "text" as const, text: typeof data === "string" ? data : JSON.stringify(data, null, 2) },
      ],
    };
  }

  private err(msg: string, status?: number) {
    return {
      content: [
        { type: "text" as const, text: `Ошибка${status ? ` ${status}` : ""}: ${msg}` },
      ],
      isError: true,
    };
  }

  async init() {
    const s = this.server;
    const call = this.call.bind(this);
    const ok = this.ok.bind(this);
    const err = this.err.bind(this);
    const wrap = async (r: Awaited<ReturnType<typeof this.call>>) =>
      r.ok ? ok(r.data) : err(r.error ?? "unknown", r.status);

    /* ===================== General / Info ===================== */

    s.tool("get_version", {}, async () => wrap(await call("/version")));

    s.tool("healthcheck", {}, async () => wrap(await call("/healthcheck")));

    s.tool(
      "server_health",
      {},
      async () => {
        const base = (this.env.COOLIFY_BASE_URL || "").replace(/\/$/, "");
        try {
          const res = await fetch(`${base}/api/health`);
          const text = await res.text();
          return ok({ status: res.status, body: text });
        } catch (e) {
          return err(e instanceof Error ? e.message : String(e));
        }
      },
    );

    s.tool("enable_api", {}, async () => wrap(await call("/enable")));
    s.tool("disable_api", {}, async () => wrap(await call("/disable")));

    /* ===================== Resources (overview) ===================== */

    s.tool(
      "list_resources",
      {},
      async () => wrap(await call("/resources")),
    );

    /* ===================== Teams ===================== */

    s.tool("list_teams", {}, async () => wrap(await call("/teams")));
    s.tool(
      "get_team",
      { id: z.string().describe("ID команды (число или UUID)") },
      async ({ id }) => wrap(await call(`/teams/${id}`)),
    );
    s.tool(
      "get_team_members",
      { id: z.string() },
      async ({ id }) => wrap(await call(`/teams/${id}/members`)),
    );
    s.tool("get_current_team", {}, async () => wrap(await call("/teams/current")));
    s.tool("get_current_team_members", {}, async () => wrap(await call("/teams/current/members")));

    /* ===================== Servers ===================== */

    s.tool("list_servers", {}, async () => wrap(await call("/servers")));
    s.tool(
      "get_server",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/servers/${uuid}`)),
    );
    s.tool(
      "server_resources",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/servers/${uuid}/resources`)),
    );
    s.tool(
      "server_domains",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/servers/${uuid}/domains`)),
    );
    s.tool(
      "validate_server",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/servers/${uuid}/validate`)),
    );
    s.tool(
      "create_server",
      {
        name: z.string(),
        description: z.string().optional(),
        ip: z.string().describe("IP-адрес сервера"),
        port: z.number().int().default(22),
        user: z.string().default("root"),
        private_key_uuid: z.string().describe("UUID SSH-ключа из list_private_keys"),
        is_build_server: z.boolean().optional(),
        instant_validate: z.boolean().optional(),
      },
      async (body) =>
        wrap(await call("/servers", { method: "POST", body: JSON.stringify(body) })),
    );
    s.tool(
      "update_server",
      {
        uuid: z.string(),
        body: z.record(z.string(), z.unknown()).describe("Поля для PATCH (name, description, ip, port, user, etc.)"),
      },
      async ({ uuid, body }) =>
        wrap(await call(`/servers/${uuid}`, { method: "PATCH", body: JSON.stringify(body) })),
    );
    s.tool(
      "delete_server",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/servers/${uuid}`, { method: "DELETE" })),
    );

    /* ===================== Projects ===================== */

    s.tool("list_projects", {}, async () => wrap(await call("/projects")));
    s.tool(
      "get_project",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/projects/${uuid}`)),
    );
    s.tool(
      "get_project_environment",
      {
        uuid: z.string().describe("UUID проекта"),
        environment: z.string().describe("Имя или UUID окружения (production / staging / etc.)"),
      },
      async ({ uuid, environment }) =>
        wrap(await call(`/projects/${uuid}/${encodeURIComponent(environment)}`)),
    );
    s.tool(
      "create_project",
      {
        name: z.string(),
        description: z.string().optional(),
      },
      async (body) =>
        wrap(await call("/projects", { method: "POST", body: JSON.stringify(body) })),
    );
    s.tool(
      "update_project",
      {
        uuid: z.string(),
        name: z.string().optional(),
        description: z.string().optional(),
      },
      async ({ uuid, ...body }) =>
        wrap(await call(`/projects/${uuid}`, { method: "PATCH", body: JSON.stringify(body) })),
    );
    s.tool(
      "delete_project",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/projects/${uuid}`, { method: "DELETE" })),
    );

    /* ===================== Private Keys ===================== */

    s.tool("list_private_keys", {}, async () => wrap(await call("/security/keys")));
    s.tool(
      "get_private_key",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/security/keys/${uuid}`)),
    );
    s.tool(
      "create_private_key",
      {
        name: z.string(),
        description: z.string().optional(),
        private_key: z.string().describe("Приватный SSH-ключ (включая BEGIN/END строки)"),
      },
      async (body) =>
        wrap(await call("/security/keys", { method: "POST", body: JSON.stringify(body) })),
    );
    s.tool(
      "update_private_key",
      {
        uuid: z.string(),
        name: z.string().optional(),
        description: z.string().optional(),
        private_key: z.string().optional(),
      },
      async (body) =>
        wrap(await call("/security/keys", { method: "PATCH", body: JSON.stringify(body) })),
    );
    s.tool(
      "delete_private_key",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/security/keys/${uuid}`, { method: "DELETE" })),
    );

    /* ===================== Applications: read + control ===================== */

    s.tool("list_applications", {}, async () => wrap(await call("/applications")));
    s.tool(
      "get_application",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/applications/${uuid}`)),
    );
    s.tool(
      "start_application",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/applications/${uuid}/start`)),
    );
    s.tool(
      "stop_application",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/applications/${uuid}/stop`)),
    );
    s.tool(
      "restart_application",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/applications/${uuid}/restart`)),
    );
    s.tool(
      "deploy_application",
      {
        uuid: z.string(),
        force: z.boolean().default(false).describe("Force rebuild без кэша"),
      },
      async ({ uuid, force }) =>
        wrap(await call(`/deploy?uuid=${encodeURIComponent(uuid)}&force=${force}`, { method: "POST" })),
    );
    s.tool(
      "deploy_by_tag",
      {
        tag: z.string().describe("Tag или список UUID через запятую"),
        force: z.boolean().default(false),
      },
      async ({ tag, force }) =>
        wrap(await call(`/deploy?tag=${encodeURIComponent(tag)}&force=${force}`, { method: "POST" })),
    );
    s.tool(
      "update_application",
      {
        uuid: z.string(),
        body: z.record(z.string(), z.unknown()).describe("Поля для PATCH (git_branch, ports_exposes, fqdn, build_pack, etc.)"),
      },
      async ({ uuid, body }) =>
        wrap(await call(`/applications/${uuid}`, { method: "PATCH", body: JSON.stringify(body) })),
    );
    s.tool(
      "delete_application",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/applications/${uuid}`, { method: "DELETE" })),
    );

    /* ===================== Applications: create ===================== */

    s.tool(
      "create_application",
      {
        source: z
          .enum(["public", "private-deploy-key", "private-github-app", "dockerfile", "dockerimage", "dockercompose"])
          .describe("Тип источника"),
        params: z.record(z.string(), z.unknown()).describe(
          "Тело запроса — поля зависят от source. Обязательные всегда: project_uuid, server_uuid, environment_name. Для public: git_repository, git_branch, build_pack. Для dockerimage: docker_registry_image_name, docker_registry_image_tag. Для dockerfile: dockerfile (содержимое). См. https://coolify.io/docs/api-reference",
        ),
      },
      async ({ source, params }) =>
        wrap(await call(`/applications/${source}`, { method: "POST", body: JSON.stringify(params) })),
    );

    /* ===================== Applications: envs ===================== */

    s.tool(
      "list_application_envs",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/applications/${uuid}/envs`)),
    );
    s.tool(
      "create_application_env",
      {
        uuid: z.string(),
        key: z.string(),
        value: z.string(),
        is_preview: z.boolean().default(false),
        is_build_time: z.boolean().default(false),
        is_literal: z.boolean().optional(),
        is_multiline: z.boolean().optional(),
        is_shown_once: z.boolean().optional(),
      },
      async ({ uuid, ...body }) =>
        wrap(await call(`/applications/${uuid}/envs`, { method: "POST", body: JSON.stringify(body) })),
    );
    s.tool(
      "update_application_env",
      {
        uuid: z.string(),
        key: z.string(),
        value: z.string(),
        is_preview: z.boolean().default(false),
        is_build_time: z.boolean().default(false),
        is_literal: z.boolean().optional(),
        is_multiline: z.boolean().optional(),
        is_shown_once: z.boolean().optional(),
      },
      async ({ uuid, ...body }) =>
        wrap(await call(`/applications/${uuid}/envs`, { method: "PATCH", body: JSON.stringify(body) })),
    );
    s.tool(
      "update_application_envs_bulk",
      {
        uuid: z.string(),
        data: z
          .array(
            z.object({
              key: z.string(),
              value: z.string(),
              is_preview: z.boolean().optional(),
              is_build_time: z.boolean().optional(),
              is_literal: z.boolean().optional(),
              is_multiline: z.boolean().optional(),
              is_shown_once: z.boolean().optional(),
            }),
          )
          .describe("Массив переменных для батч update/create"),
      },
      async ({ uuid, data }) =>
        wrap(
          await call(`/applications/${uuid}/envs/bulk`, {
            method: "PATCH",
            body: JSON.stringify({ data }),
          }),
        ),
    );
    s.tool(
      "delete_application_env",
      {
        uuid: z.string(),
        env_uuid: z.string(),
      },
      async ({ uuid, env_uuid }) =>
        wrap(await call(`/applications/${uuid}/envs/${env_uuid}`, { method: "DELETE" })),
    );

    /* ===================== Services ===================== */

    s.tool("list_services", {}, async () => wrap(await call("/services")));
    s.tool(
      "get_service",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/services/${uuid}`)),
    );
    s.tool(
      "start_service",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/services/${uuid}/start`)),
    );
    s.tool(
      "stop_service",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/services/${uuid}/stop`)),
    );
    s.tool(
      "restart_service",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/services/${uuid}/restart`)),
    );
    s.tool(
      "create_service",
      {
        type: z.string().describe("Тип сервиса, например 'umami', 'plausible', 'directus'. Список в docs/services"),
        project_uuid: z.string(),
        server_uuid: z.string(),
        environment_name: z.string().default("production"),
        name: z.string().optional(),
        description: z.string().optional(),
        instant_deploy: z.boolean().optional(),
      },
      async (body) =>
        wrap(await call("/services", { method: "POST", body: JSON.stringify(body) })),
    );
    s.tool(
      "delete_service",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/services/${uuid}`, { method: "DELETE" })),
    );

    /* ===================== Databases ===================== */

    s.tool("list_databases", {}, async () => wrap(await call("/databases")));
    s.tool(
      "get_database",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/databases/${uuid}`)),
    );
    s.tool(
      "start_database",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/databases/${uuid}/start`)),
    );
    s.tool(
      "stop_database",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/databases/${uuid}/stop`)),
    );
    s.tool(
      "restart_database",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/databases/${uuid}/restart`)),
    );
    s.tool(
      "update_database",
      {
        uuid: z.string(),
        body: z.record(z.string(), z.unknown()),
      },
      async ({ uuid, body }) =>
        wrap(await call(`/databases/${uuid}`, { method: "PATCH", body: JSON.stringify(body) })),
    );
    s.tool(
      "delete_database",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/databases/${uuid}`, { method: "DELETE" })),
    );
    s.tool(
      "create_database",
      {
        engine: z
          .enum(["postgresql", "mysql", "mariadb", "mongodb", "redis", "keydb", "dragonfly", "clickhouse"])
          .describe("Тип БД"),
        params: z.record(z.string(), z.unknown()).describe(
          "Тело POST. Обязательные всегда: project_uuid, server_uuid, environment_name. Опциональные: name, description, image, postgres_user, postgres_password, postgres_db (и аналоги для других БД), public_port, is_public, instant_deploy. См. docs/api-reference/databases",
        ),
      },
      async ({ engine, params }) =>
        wrap(await call(`/databases/${engine}`, { method: "POST", body: JSON.stringify(params) })),
    );

    /* ===================== Deployments ===================== */

    s.tool(
      "list_deployments",
      {},
      async () => wrap(await call("/deployments")),
    );
    s.tool(
      "get_deployment",
      { uuid: z.string() },
      async ({ uuid }) => wrap(await call(`/deployments/${uuid}`)),
    );

    /* ===================== Generic API call (fallback) ===================== */

    s.tool(
      "coolify_api_call",
      {
        method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
        path: z.string().describe("Путь без префикса /api/v1, например '/applications' или '/teams/current'"),
        body: z.record(z.string(), z.unknown()).optional().describe("JSON body для POST/PUT/PATCH"),
        query: z.record(z.string(), z.string()).optional().describe("Query параметры"),
      },
      async ({ method, path, body, query }) => {
        let p = path.startsWith("/") ? path : `/${path}`;
        if (query && Object.keys(query).length > 0) {
          const qs = new URLSearchParams(query).toString();
          p += (p.includes("?") ? "&" : "?") + qs;
        }
        return wrap(
          await call(p, {
            method,
            body: body && ["POST", "PUT", "PATCH"].includes(method) ? JSON.stringify(body) : undefined,
          }),
        );
      },
    );
  }
}

/* ============================================================================ */
/*  HTTP-роутер: проверяет Bearer и проксирует на Durable Object                */
/* ============================================================================ */

const app = new Hono<{ Bindings: Env }>();

app.get("/", (c) =>
  c.text(
    "mcp-coolify-worker v2.0.0 is up.\n\nEndpoints:\n  /sse      MCP SSE transport\n  /mcp      MCP Streamable HTTP transport\n  /healthz  liveness probe (no auth)\n\nAuth: Authorization: Bearer <MCP_AUTH_TOKEN>\n",
  ),
);

app.get("/healthz", (c) => c.json({ ok: true, service: "mcp-coolify-worker", version: "2.0.0" }));

async function requireBearer(req: Request, env: Env): Promise<Response | null> {
  const auth = req.headers.get("Authorization") || "";
  const expected = `Bearer ${env.MCP_AUTH_TOKEN}`;
  if (!env.MCP_AUTH_TOKEN || auth !== expected) {
    return new Response("Unauthorized", { status: 401 });
  }
  return null;
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === "/sse" || url.pathname.startsWith("/sse/")) {
      const guard = await requireBearer(req, env);
      if (guard) return guard;
      return CoolifyMCP.serveSSE("/sse").fetch(req, env, ctx);
    }
    if (url.pathname === "/mcp" || url.pathname.startsWith("/mcp/")) {
      const guard = await requireBearer(req, env);
      if (guard) return guard;
      return CoolifyMCP.serve("/mcp").fetch(req, env, ctx);
    }

    return app.fetch(req, env, ctx);
  },
};
