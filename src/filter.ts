import { matchesList, matchesSet } from "./domain-list";
import type { Env } from "./env";
import { getList } from "./lists-store";
import type { Settings } from "./settings";

export type Verdict =
  | { blocked: false; reason: "allowlist"; rule: string }
  | { blocked: false; reason: null }
  | { blocked: true; reason: "denylist"; rule: string }
  | { blocked: true; reason: "blocklist"; rule: string; list: string };

const setCache = new WeakMap<string[], Set<string>>();
function asSet(values: string[]): Set<string> {
  let set = setCache.get(values);
  if (!set) {
    set = new Set(values);
    setCache.set(values, set);
  }
  return set;
}

/** Allowlist wins over everything, then the denylist, then enabled blocklists. */
export async function decide(env: Env, domain: string, settings: Settings): Promise<Verdict> {
  const allowed = matchesSet(domain, asSet(settings.allow));
  if (allowed) return { blocked: false, reason: "allowlist", rule: allowed };

  const denied = matchesSet(domain, asSet(settings.deny));
  if (denied) return { blocked: true, reason: "denylist", rule: denied };

  for (const id of settings.lists) {
    const rule = matchesList(domain, await getList(env, id));
    if (rule) return { blocked: true, reason: "blocklist", rule, list: id };
  }
  return { blocked: false, reason: null };
}
