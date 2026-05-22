/**
 * MCP-сервер для Coolify на Cloudflare Workers.
 *
 * Транспорт: SSE (/sse) и Streamable HTTP (/mcp). Cursor подключается
 * по любому из них — обычно /sse стабильнее, проверено на mcp-gh-worker.
 *
 * Авторизация:
 *  - Сам Worker защищён Bearer-токеном (MCP_AUTH_TOKEN).
 *    Cursor шлёт его в Authorization header: "Bearer <token>".
 *  - Worker ходит на Coolify с COOLIFY_TOKEN (Bearer) на COOLIFY_BASE_URL.
 *
 * Coolify API префикс: <BASE_URL>/api/v1/*
 * Документация: https://coolify.io/docs/api-reference/api/operations/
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

/* ────────────────────────────────────────────────────────────────────────── */
/*  Coolify MCP — Durable Object                                              */
/* ────────────────────────────────────────────────────────────────────────── */

export class CoolifyMCP extends McpAgent<Env> {
  server = new McpServer({
    name: "coolify",
    version: "1.0.0",
  });

  /** Общий хелпер для Coolify REST. Возвращает {ok,data} или {ok:false,error}. */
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

  /** Стандартный success-ответ для MCP. */
  private ok(data: unknown) {
    return {
      content: [
        { type: "text" as const, text: typeof data === "string" ? data : JSON.stringify(data, null, 2) },
      ],
    };
  }

  /** Стандартный error-ответ для MCP. */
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

    /* ─────────────── Health / Info ─────────────── */

    s.tool(
      "health_check",
      {},
      async () => {
        const base = (this.env.COOLIFY_BASE_URL || "").replace(/\/$/, "");
        try {
          const res = await fetch(`${base}/api/health`);
          const text = await res.text();
          return this.ok({ status: res.status, body: text });
        } catch (e) {
          return this.err(e instanceof Error ? e.message : String(e));
        }
      },
    );

    s.tool(
      "list_teams",
      {},
      async () => {
        const r = await this.call("/teams");
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    /* ─────────────── Servers ─────────────── */

    s.tool(
      "list_servers",
      {},
      async () => {
        const r = await this.call("/servers");
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "get_server",
      { uuid: z.string().describe("UUID сервера") },
      async ({ uuid }) => {
        const r = await this.call(`/servers/${uuid}`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "server_resources",
      { uuid: z.string().describe("UUID сервера") },
      async ({ uuid }) => {
        const r = await this.call(`/servers/${uuid}/resources`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    /* ─────────────── Projects ─────────────── */

    s.tool(
      "list_projects",
      {},
      async () => {
        const r = await this.call("/projects");
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "get_project",
      { uuid: z.string().describe("UUID проекта") },
      async ({ uuid }) => {
        const r = await this.call(`/projects/${uuid}`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    /* ─────────────── Applications ─────────────── */

    s.tool(
      "list_applications",
      {},
      async () => {
        const r = await this.call("/applications");
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "get_application",
      { uuid: z.string().describe("UUID приложения") },
      async ({ uuid }) => {
        const r = await this.call(`/applications/${uuid}`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "start_application",
      { uuid: z.string() },
      async ({ uuid }) => {
        const r = await this.call(`/applications/${uuid}/start`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "stop_application",
      { uuid: z.string() },
      async ({ uuid }) => {
        const r = await this.call(`/applications/${uuid}/stop`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "restart_application",
      { uuid: z.string() },
      async ({ uuid }) => {
        const r = await this.call(`/applications/${uuid}/restart`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "deploy_application",
      {
        uuid: z.string().describe("UUID приложения"),
        force: z.boolean().default(false).describe("Forced rebuild без кэша"),
      },
      async ({ uuid, force }) => {
        const r = await this.call(`/deploy?uuid=${encodeURIComponent(uuid)}&force=${force}`, {
          method: "POST",
        });
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    /* ─────────────── Application Envs ─────────────── */

    s.tool(
      "list_application_envs",
      { uuid: z.string() },
      async ({ uuid }) => {
        const r = await this.call(`/applications/${uuid}/envs`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "create_application_env",
      {
        uuid: z.string(),
        key: z.string(),
        value: z.string(),
        is_preview: z.boolean().default(false),
        is_build_time: z.boolean().default(false),
      },
      async ({ uuid, key, value, is_preview, is_build_time }) => {
        const r = await this.call(`/applications/${uuid}/envs`, {
          method: "POST",
          body: JSON.stringify({ key, value, is_preview, is_build_time }),
        });
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "update_application_env",
      {
        uuid: z.string(),
        key: z.string(),
        value: z.string(),
        is_preview: z.boolean().default(false),
        is_build_time: z.boolean().default(false),
      },
      async ({ uuid, key, value, is_preview, is_build_time }) => {
        const r = await this.call(`/applications/${uuid}/envs`, {
          method: "PATCH",
          body: JSON.stringify({ key, value, is_preview, is_build_time }),
        });
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "delete_application_env",
      {
        uuid: z.string().describe("UUID приложения"),
        env_uuid: z.string().describe("UUID переменной окружения"),
      },
      async ({ uuid, env_uuid }) => {
        const r = await this.call(`/applications/${uuid}/envs/${env_uuid}`, {
          method: "DELETE",
        });
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    /* ─────────────── Services ─────────────── */

    s.tool(
      "list_services",
      {},
      async () => {
        const r = await this.call("/services");
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "get_service",
      { uuid: z.string() },
      async ({ uuid }) => {
        const r = await this.call(`/services/${uuid}`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "start_service",
      { uuid: z.string() },
      async ({ uuid }) => {
        const r = await this.call(`/services/${uuid}/start`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "stop_service",
      { uuid: z.string() },
      async ({ uuid }) => {
        const r = await this.call(`/services/${uuid}/stop`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "restart_service",
      { uuid: z.string() },
      async ({ uuid }) => {
        const r = await this.call(`/services/${uuid}/restart`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    /* ─────────────── Databases ─────────────── */

    s.tool(
      "list_databases",
      {},
      async () => {
        const r = await this.call("/databases");
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "get_database",
      { uuid: z.string() },
      async ({ uuid }) => {
        const r = await this.call(`/databases/${uuid}`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "start_database",
      { uuid: z.string() },
      async ({ uuid }) => {
        const r = await this.call(`/databases/${uuid}/start`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "stop_database",
      { uuid: z.string() },
      async ({ uuid }) => {
        const r = await this.call(`/databases/${uuid}/stop`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "restart_database",
      { uuid: z.string() },
      async ({ uuid }) => {
        const r = await this.call(`/databases/${uuid}/restart`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    /* ─────────────── Deployments ─────────────── */

    s.tool(
      "list_deployments",
      {
        uuid: z.string().optional().describe("UUID приложения, опционально — если не задан, все"),
      },
      async ({ uuid }) => {
        const path = uuid ? `/deployments/applications/${uuid}` : "/deployments";
        const r = await this.call(path);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    s.tool(
      "get_deployment",
      { uuid: z.string().describe("UUID деплоя") },
      async ({ uuid }) => {
        const r = await this.call(`/deployments/${uuid}`);
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );

    /* ─────────────── Private keys (read-only) ─────────────── */

    s.tool(
      "list_private_keys",
      {},
      async () => {
        const r = await this.call("/security/keys");
        return r.ok ? this.ok(r.data) : this.err(r.error ?? "unknown", r.status);
      },
    );
  }
}

/* ────────────────────────────────────────────────────────────────────────── */
/*  HTTP-роутер: проверяет Bearer и проксирует на Durable Object              */
/* ────────────────────────────────────────────────────────────────────────── */

const app = new Hono<{ Bindings: Env }>();

// Корневая страница — для проверки что воркер живой
app.get("/", (c) =>
  c.text(
    "mcp-coolify-worker is up.\n\nEndpoints:\n  /sse  — MCP SSE transport\n  /mcp  — MCP Streamable HTTP transport\n\nAuth: Authorization: Bearer <MCP_AUTH_TOKEN>\n",
  ),
);

// Health-check без авторизации, чтобы можно было curl'ом проверить
app.get("/healthz", (c) => c.json({ ok: true, service: "mcp-coolify-worker" }));

// Bearer-guard для /sse и /mcp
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

    // SSE и Streamable HTTP — оба требуют Bearer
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

    // Всё остальное — через Hono (корень, healthz)
    return app.fetch(req, env, ctx);
  },
};
