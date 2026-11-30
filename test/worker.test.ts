import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeQuery, parseQuestion, TYPE_A } from "../src/dns";
import worker from "../src/index";
import { clearListCache } from "../src/lists-store";
import { resetSettingsCache } from "../src/settings";
import type { RefreshResult as Refresh } from "../src/lists-store";
import { ctx, makeEnv } from "./helpers";

const ORIGIN = "https://dns.example.workers.dev";
const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const call = (env: ReturnType<typeof makeEnv>, path: string, init?: RequestInit) =>
  worker.fetch!(new Request(ORIGIN + path, init) as never, env, ctx);

const upstreamAnswer = new Uint8Array([0xab, 0xcd, 0x81, 0x80, 0, 1, 0, 0, 0, 0, 0, 0]);

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  resetSettingsCache();
  clearListCache();
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://lists.test/lists/index.json") {
      return Response.json({ "hagezi-pro": { count: 2, bytes: 26, version: "v1", updatedAt: "2026-01-01T00:00:00Z" } });
    }
    if (url === "https://lists.test/lists/hagezi-pro.txt") return new Response("ads.example.com\ndoubleclick.net");
    if (url.startsWith("https://lists.test/")) return new Response("missing", { status: 404 });
    return new Response(upstreamAnswer, { headers: { "content-type": "application/dns-message" } });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

async function seededEnv() {
  const env = makeEnv();
  env.STORE.data.set("list:hagezi-pro", "ads.example.com\ndoubleclick.net");
  return env;
}

describe("DNS-over-HTTPS", () => {
  it("blocks a listed subdomain over GET", async () => {
    const env = await seededEnv();
    const query = encodeQuery("stats.g.doubleclick.net", TYPE_A, 9);
    const response = await call(env, `/dns-query?dns=${toBase64Url(query)}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/dns-message");
    const body = new Uint8Array(await response.arrayBuffer());
    expect(parseQuestion(body).id).toBe(9);
    expect([...body.subarray(body.length - 4)]).toEqual([0, 0, 0, 0]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards allowed names upstream over POST", async () => {
    const env = await seededEnv();
    const response = await call(env, "/dns-query/laptop", {
      method: "POST",
      headers: { "content-type": "application/dns-message" },
      body: encodeQuery("example.org"),
    });
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([...upstreamAnswer]);
    expect(fetchMock).toHaveBeenCalledWith("https://cloudflare-dns.com/dns-query", expect.anything());
  });

  it("lets the allowlist override blocklists and the denylist block anything", async () => {
    const env = await seededEnv();
    env.STORE.data.set("settings", JSON.stringify({ allow: ["doubleclick.net"], deny: ["example.org"] }));
    const allowed = await call(env, `/dns-query?dns=${toBase64Url(encodeQuery("doubleclick.net"))}`);
    expect([...new Uint8Array(await allowed.arrayBuffer())]).toEqual([...upstreamAnswer]);
    const denied = new Uint8Array(
      await (await call(env, `/dns-query?dns=${toBase64Url(encodeQuery("www.example.org"))}`)).arrayBuffer(),
    );
    expect([...denied.subarray(denied.length - 4)]).toEqual([0, 0, 0, 0]);
  });

  it("rejects bad requests", async () => {
    const env = await seededEnv();
    expect((await call(env, "/dns-query")).status).toBe(400);
    expect((await call(env, "/dns-query?dns=AAAA")).status).toBe(400);
    expect((await call(env, "/dns-query/Bad_Name!?dns=AAAA")).status).toBe(400);
    const wrongType = await call(env, "/dns-query", {
      method: "POST",
      body: "x",
      headers: { "content-type": "text/plain" },
    });
    expect(wrongType.status).toBe(400);
  });
});

describe("dashboard API", () => {
  async function login(env: ReturnType<typeof makeEnv>) {
    const response = await call(env, "/api/login", { method: "POST", body: JSON.stringify({ password: "hunter2" }) });
    expect(response.status).toBe(200);
    return response.headers.get("set-cookie")!.split(";")[0];
  }

  it("requires the password", async () => {
    const env = makeEnv();
    expect((await call(env, "/api/settings")).status).toBe(401);
    const wrong = await call(env, "/api/login", { method: "POST", body: JSON.stringify({ password: "nope" }) });
    expect(wrong.status).toBe(401);
  });

  it("saves sanitised settings", async () => {
    const env = makeEnv();
    const cookie = await login(env);
    const response = await call(env, "/api/settings", {
      method: "PUT",
      headers: { cookie },
      body: JSON.stringify({
        deny: ["HTTPS://Ads.Test/x", "not a domain"],
        lists: ["hagezi-pro", "nope"],
        retentionDays: 99,
      }),
    });
    const saved = await response.json();
    expect(saved).toMatchObject({ deny: ["ads.test"], lists: ["hagezi-pro"], retentionDays: 30 });
  });

  it("refreshes lists from the published index and skips unchanged versions", async () => {
    const env = makeEnv();
    const cookie = await login(env);
    const first = (await (
      await call(env, "/api/lists/refresh", { method: "POST", headers: { cookie } })
    ).json()) as Refresh;
    expect(first.updated).toEqual(["hagezi-pro"]);
    expect(env.STORE.data.get("list:hagezi-pro")).toBe("ads.example.com\ndoubleclick.net");
    const second = (await (
      await call(env, "/api/lists/refresh", { method: "POST", headers: { cookie } })
    ).json()) as Refresh;
    expect(second.updated).toEqual([]);
    expect(second.unchanged).toContain("hagezi-pro");

    const test = await (await call(env, "/api/test?domain=ads.example.com", { headers: { cookie } })).json();
    expect(test).toMatchObject({ blocked: true, reason: "blocklist", list: "hagezi-pro" });
  });

  it("reports analytics as unavailable without a database", async () => {
    const env = makeEnv();
    const cookie = await login(env);
    expect((await call(env, "/api/stats", { headers: { cookie } })).status).toBe(501);
  });
});

describe("pages", () => {
  it("serves the dashboard and an Apple profile", async () => {
    const env = makeEnv();
    const page = await call(env, "/");
    expect(await page.text()).toContain("Ad Block DNS");
    const profile = await call(env, "/apple.mobileconfig?device=ipad");
    expect(profile.headers.get("content-type")).toBe("application/x-apple-aspen-config");
    expect(await profile.text()).toContain(`${ORIGIN}/dns-query/ipad`);
  });
});
