/**
 * A blocklist stored as one newline-separated string sorted in code-unit
 * order. Lookups binary-search the raw text, so loading a 200k-entry list
 * costs no parsing time — important on the Workers free plan's CPU budget.
 */
export class SortedDomainList {
  constructor(private readonly text: string) {}

  get size(): number {
    if (this.text.length === 0) return 0;
    let count = 1;
    for (let i = this.text.indexOf("\n"); i !== -1; i = this.text.indexOf("\n", i + 1)) count++;
    return this.text.endsWith("\n") ? count - 1 : count;
  }

  has(domain: string): boolean {
    const text = this.text;
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const start = mid === 0 ? 0 : text.lastIndexOf("\n", mid - 1) + 1;
      let end = text.indexOf("\n", start);
      if (end === -1) end = text.length;
      const line = text.slice(start, end);
      if (line === domain) return true;
      if (line < domain) lo = end + 1;
      else hi = start;
    }
    return false;
  }
}

/** "a.b.example.com" → ["a.b.example.com", "b.example.com", "example.com", "com"] */
export function domainAndParents(domain: string): string[] {
  const out: string[] = [];
  let current = domain;
  for (;;) {
    out.push(current);
    const dot = current.indexOf(".");
    if (dot === -1) return out;
    current = current.slice(dot + 1);
  }
}

/** Matches a domain or any of its parents against a small in-memory set. */
export function matchesSet(domain: string, set: ReadonlySet<string>): string | null {
  for (const candidate of domainAndParents(domain)) {
    if (set.has(candidate)) return candidate;
  }
  return null;
}

export function matchesList(domain: string, list: SortedDomainList): string | null {
  for (const candidate of domainAndParents(domain)) {
    if (list.has(candidate)) return candidate;
  }
  return null;
}

const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)*[a-z0-9_](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Normalises user input like "https://*.Ads.example.com/path" to "ads.example.com". */
export function normaliseDomain(input: string): string | null {
  let value = input.trim().toLowerCase();
  value = value.replace(/^[a-z]+:\/\//, "").replace(/[/:?#].*$/, "");
  value = value.replace(/^\*\./, "").replace(/^\.+|\.+$/g, "");
  return DOMAIN_RE.test(value) ? value : null;
}
