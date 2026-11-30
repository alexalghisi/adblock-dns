import { checkPassword, clearSessionCookie, createSessionCookie, isAuthenticated } from "./auth";
import catalog from "./catalog.json";
import dashboardHtml from "./dashboard.html";
import { base64UrlDecode, buildBlockedResponse, DnsParseError, parseQuestion } from "./dns";
import { normaliseDomain } from "./domain-list";
import type { Env } from "./env";
import { decide } from "./filter";
import { getListMeta, refreshLists } from "./lists-store";
import { buildMobileConfig } from "./mobileconfig";
import { loadSettings, saveSettings, type Settings, UPSTREAMS } from "./settings";
import { flush, pruneOldStats, recentLogs, StatsBuffer, summary } from "./stats";

const DNS_MESSAGE = "application/dns-message";
const MAX_DNS_MESSAGE = 4096;
const DEVICE_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

const stats = new StatsBuffer();

const json = (data: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(data), {
    ...init,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...init.headers },
  });

const errorJson = (status: number, error: string) => json({ error }, { status });

function deviceFromPath(pathname: string): string | null {
  const rest = pathname.slice("/dns-query".length).replace(/^\/+|\/+$/g, "");
  if (rest === "") return "default";
  const device = decodeURIComponent(rest).toLowerCase();
  return DEVICE_RE.test(device) ? device : null;
}

async function readDnsMessage(request: Request, url: URL): Promise<Uint8Array | null> {
  if (request.method === "GET") {
    const dns = url.searchParams.get("dns");
    if (!dns || dns.length > (MAX_DNS_MESSAGE * 4) / 3 + 4) return null;
    try {
      return base64UrlDecode(dns);
    } catch {
      return null;
    }
  }
  if (request.method === "POST") {
    if (!(request.headers.get("content-type") ?? "").startsWith(DNS_MESSAGE)) return null;
    const body = new Uint8Array(await request.arrayBuffer());
    return body.length > 0 && body.length <= MAX_DNS_MESSAGE ? body : null;
  }
  return null;
}

async function handleDnsQuery(request: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
  const device = deviceFromPath(url.pathname);
  if (!device) return new Response("Invalid device name", { status: 400 });

  const message = await readDnsMessage(request, url);
  if (!message) return new Response("Expected an RFC 8484 DNS query", { status: 400 });

  let question;
  try {
    question = parseQuestion(message);
  } catch (error) {
    if (error instanceof DnsParseError) return new Response(error.message, { status: 400 });
    throw error;
  }

  const settings = await loadSettings(env);
  const verdict = await decide(env, question.name, settings);

  if (env.DB) {
    stats.record(
      {
        device,
        domain: question.name,
        blocked: verdict.blocked,
        reason: verdict.blocked ? (verdict.reason === "blocklist" ? verdict.list : "denylist") : verdict.reason,
        at: Date.now(),
      },
      settings.logAllowed,
    );
    if (stats.shouldFlush()) ctx.waitUntil(flush(env.DB, stats).catch((e) => console.error("stats flush", e)));
  }

  if (verdict.blocked) {
    return new Response(buildBlockedResponse(message, question, settings.blockMode), {
      headers: { "content-type": DNS_MESSAGE, "cache-control": "max-age=300" },
    });
  }

  const upstream = await fetch(UPSTREAMS[settings.upstream], {
    method: "POST",
    headers: { "content-type": DNS_MESSAGE, accept: DNS_MESSAGE },
    body: message,
  });
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      "content-type": upstream.headers.get("content-type") ?? DNS_MESSAGE,
      "cache-control": upstream.headers.get("cache-control") ?? "max-age=60",
    },
  });
}

function handleMobileConfig(url: URL): Response {
  const device = (url.searchParams.get("device") ?? "iphone").toLowerCase();
  if (!DEVICE_RE.test(device)) return new Response("Invalid device name", { status: 400 });
  const serverUrl = `${url.origin}/dns-query/${device}`;
  return new Response(buildMobileConfig(serverUrl, device, url.hostname), {
    headers: {
      "content-type": "application/x-apple-aspen-config",
      "content-disposition": `attachment; filename="adblock-dns-${device}.mobileconfig"`,
    },
  });
}

async function handleApi(request: Request, url: URL, env: Env): Promise<Response> {
  const route = `${request.method} ${url.pathname}`;

  if (route === "POST /api/login") {
    if (!env.ADMIN_PASSWORD) return errorJson(503, "ADMIN_PASSWORD is not configured");
    const body = (await request.json().catch(() => ({}))) as { password?: unknown };
    if (!(await checkPassword(body.password, env.ADMIN_PASSWORD))) return errorJson(401, "Wrong password");
    return json({ ok: true }, { headers: { "set-cookie": await createSessionCookie(env.ADMIN_PASSWORD) } });
  }
  if (route === "POST /api/logout") {
    return json({ ok: true }, { headers: { "set-cookie": clearSessionCookie() } });
  }

  if (!(await isAuthenticated(request, env.ADMIN_PASSWORD))) return errorJson(401, "Not signed in");

  switch (route) {
    case "GET /api/session":
      return json({ ok: true, analytics: Boolean(env.DB) });
    case "GET /api/settings":
      return json(await loadSettings(env));
    case "PUT /api/settings": {
      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body || typeof body !== "object") return errorJson(400, "Expected a JSON object");
      return json(await saveSettings(env, body as Partial<Settings>));
    }
    case "GET /api/lists": {
      const meta = await getListMeta(env);
      return json(catalog.map((l) => ({ ...l, meta: meta[l.id] ?? null })));
    }
    case "POST /api/lists/refresh":
      try {
        return json(await refreshLists(env));
      } catch (error) {
        return errorJson(502, error instanceof Error ? error.message : String(error));
      }
    case "GET /api/test": {
      const domain = normaliseDomain(url.searchParams.get("domain") ?? "");
      if (!domain) return errorJson(400, "Invalid domain");
      return json({ domain, ...(await decide(env, domain, await loadSettings(env))) });
    }
    case "GET /api/stats": {
      if (!env.DB) return errorJson(501, "Analytics database not configured");
      if (stats.shouldFlush(Number.MAX_SAFE_INTEGER)) await flush(env.DB, stats);
      const hours = Math.min(24 * 30, Math.max(1, Number(url.searchParams.get("hours")) || 24));
      return json(await summary(env.DB, hours));
    }
    case "GET /api/logs": {
      if (!env.DB) return errorJson(501, "Analytics database not configured");
      if (stats.shouldFlush(Number.MAX_SAFE_INTEGER)) await flush(env.DB, stats);
      const status = url.searchParams.get("status");
      return json(
        await recentLogs(env.DB, {
          blocked: status === "blocked" ? true : status === "allowed" ? false : undefined,
          search: url.searchParams.get("q") ?? undefined,
          device: url.searchParams.get("device") ?? undefined,
          limit: Number(url.searchParams.get("limit")) || 100,
        }),
      );
    }
    default:
      return errorJson(404, "Not found");
  }
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/dns-query" || url.pathname.startsWith("/dns-query/")) {
        return await handleDnsQuery(request, url, env, ctx);
      }
      if (url.pathname === "/apple.mobileconfig") return handleMobileConfig(url);
      if (url.pathname.startsWith("/api/")) return await handleApi(request, url, env);
      if (url.pathname === "/" && request.method === "GET") {
        return new Response(dashboardHtml, {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "content-security-policy":
              "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
            "x-frame-options": "DENY",
          },
        });
      }
      return new Response("Not found", { status: 404 });
    } catch (error) {
      console.error(error);
      return new Response("Internal error", { status: 500 });
    }
  },

  async scheduled(_event, env, ctx): Promise<void> {
    ctx.waitUntil(
      (async () => {
        const result = await refreshLists(env);
        console.log("lists refreshed", JSON.stringify(result));
        if (env.DB) {
          await flush(env.DB, stats);
          await pruneOldStats(env.DB, (await loadSettings(env)).retentionDays);
        }
      })(),
    );
  },
} satisfies ExportedHandler<Env>;
