import { describe, expect, it } from "vitest";
import { dropCoveredSubdomains, parseList } from "../scripts/build-lists.mjs";

describe("parseList", () => {
  it("parses domain lists with comments and wildcards", () => {
    const set = parseList("# title\nAds.Example.com\n*.tracker.net\n\nbad entry\nlocalhost\n", "domains");
    expect([...set].sort()).toEqual(["ads.example.com", "tracker.net"]);
  });

  it("parses hosts files and ignores non-sink addresses", () => {
    const text = "127.0.0.1 localhost\n0.0.0.0 ads.example.com # comment\n0.0.0.0 0.0.0.0\n192.168.1.1 router.lan\n";
    expect([...parseList(text, "hosts")]).toEqual(["ads.example.com"]);
  });
});

describe("dropCoveredSubdomains", () => {
  it("drops subdomains of listed parents and sorts by code unit", () => {
    const out = dropCoveredSubdomains(new Set(["b.example.com", "example.com", "z.net", "a-b.com", "a.com"]));
    expect(out).toEqual(["a-b.com", "a.com", "example.com", "z.net"]);
  });
});
