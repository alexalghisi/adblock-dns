import { describe, expect, it } from "vitest";
import { domainAndParents, matchesList, matchesSet, normaliseDomain, SortedDomainList } from "../src/domain-list";

const sorted = (domains: string[]) => new SortedDomainList([...domains].sort().join("\n"));

describe("SortedDomainList", () => {
  const domains = ["ads.example.com", "doubleclick.net", "a.b", "zzz.io", "tracker-1.com", "tracker.com"];
  const list = sorted(domains);

  it("finds every entry", () => {
    for (const d of domains) expect(list.has(d)).toBe(true);
  });

  it("does not find absent or partial entries", () => {
    for (const d of ["example.com", "click.net", "a", "zzz.iox", "", "tracker", "aaa.com", "zzzz.io"]) {
      expect(list.has(d)).toBe(false);
    }
  });

  it("handles empty and single-entry lists", () => {
    expect(new SortedDomainList("").has("x.com")).toBe(false);
    expect(new SortedDomainList("").size).toBe(0);
    expect(new SortedDomainList("x.com").has("x.com")).toBe(true);
    expect(new SortedDomainList("x.com\n").size).toBe(1);
  });

  it("agrees with a Set on a large random list", () => {
    const set = new Set<string>();
    while (set.size < 5000)
      set.add(
        Math.random()
          .toString(36)
          .slice(2, 2 + (set.size % 9) + 3) + ".com",
      );
    const big = sorted([...set]);
    expect(big.size).toBe(5000);
    for (const d of set) expect(big.has(d)).toBe(true);
    for (let i = 0; i < 2000; i++) {
      const probe = Math.random().toString(36).slice(2, 9) + ".com";
      expect(big.has(probe)).toBe(set.has(probe));
    }
  });
});

describe("parent matching", () => {
  it("lists a domain and its parents", () => {
    expect(domainAndParents("a.b.example.com")).toEqual(["a.b.example.com", "b.example.com", "example.com", "com"]);
  });

  it("blocks subdomains of listed domains", () => {
    const list = sorted(["doubleclick.net"]);
    expect(matchesList("stats.g.doubleclick.net", list)).toBe("doubleclick.net");
    expect(matchesList("notdoubleclick.net", list)).toBeNull();
    expect(matchesSet("x.example.com", new Set(["example.com"]))).toBe("example.com");
  });
});

describe("normaliseDomain", () => {
  it.each([
    ["Example.COM", "example.com"],
    ["https://ads.example.com/path?x=1", "ads.example.com"],
    ["*.tracker.net", "tracker.net"],
    ["  example.com.  ", "example.com"],
    ["host:8080", "host"],
  ])("%s → %s", (input, output) => {
    expect(normaliseDomain(input)).toBe(output);
  });

  it.each(["", "bad domain.com", "-x.com", "a..b", "ex ample"])("rejects %j", (input) => {
    expect(normaliseDomain(input)).toBeNull();
  });
});
