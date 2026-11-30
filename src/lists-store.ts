import catalog from "./catalog.json";
import { SortedDomainList } from "./domain-list";
import type { Env } from "./env";

export interface ListMeta {
  id: string;
  count: number;
  bytes: number;
  version: string;
  updatedAt: string;
}

const META_KEY = "lists-meta";
const listKey = (id: string) => `list:${id}`;
const MEMORY_TTL_MS = 30 * 60_000;

const memory = new Map<string, { list: SortedDomainList; at: number }>();

export function clearListCache(): void {
  memory.clear();
}

/** Returns the list from isolate memory, falling back to KV. Missing lists are empty. */
export async function getList(env: Env, id: string): Promise<SortedDomainList> {
  const hit = memory.get(id);
  if (hit && Date.now() - hit.at < MEMORY_TTL_MS) return hit.list;
  const text = (await env.STORE.get(listKey(id), { type: "text", cacheTtl: 300 })) ?? "";
  const list = new SortedDomainList(text);
  memory.set(id, { list, at: Date.now() });
  return list;
}

export async function getListMeta(env: Env): Promise<Record<string, ListMeta>> {
  return (await env.STORE.get<Record<string, ListMeta>>(META_KEY, "json")) ?? {};
}

export interface RefreshResult {
  updated: string[];
  unchanged: string[];
  failed: { id: string; error: string }[];
}

/**
 * Pulls the prebuilt lists published by the "lists" GitHub workflow into KV.
 * Bodies are copied into KV as raw bytes so the Worker never parses them, and a
 * list is only rewritten when its version changed (KV free tier: 1k writes/day).
 */
export async function refreshLists(env: Env, ids?: string[]): Promise<RefreshResult> {
  const base = env.LISTS_BASE_URL.replace(/\/+$/, "");
  const result: RefreshResult = { updated: [], unchanged: [], failed: [] };

  const indexResponse = await fetch(`${base}/index.json`, { cf: { cacheTtl: 0 } });
  if (!indexResponse.ok) {
    throw new Error(`list index unavailable (HTTP ${indexResponse.status})`);
  }
  const index = (await indexResponse.json()) as Record<string, Omit<ListMeta, "id">>;
  const current = await getListMeta(env);
  const wanted = ids ?? catalog.map((l) => l.id);

  for (const id of wanted) {
    const remote = index[id];
    if (!remote) {
      result.failed.push({ id, error: "not published" });
      continue;
    }
    if (current[id]?.version === remote.version) {
      result.unchanged.push(id);
      continue;
    }
    try {
      const response = await fetch(`${base}/${id}.txt`, { cf: { cacheTtl: 0 } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await env.STORE.put(listKey(id), await response.arrayBuffer());
      current[id] = { id, ...remote };
      memory.delete(id);
      result.updated.push(id);
    } catch (error) {
      result.failed.push({ id, error: error instanceof Error ? error.message : String(error) });
    }
  }

  if (result.updated.length > 0) {
    await env.STORE.put(META_KEY, JSON.stringify(current));
  }
  return result;
}
