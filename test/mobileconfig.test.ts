import { describe, expect, it } from "vitest";
import { buildMobileConfig } from "../src/mobileconfig";

describe("buildMobileConfig", () => {
  it("produces a DoH profile with escaped values", () => {
    const xml = buildMobileConfig("https://dns.test/dns-query/a&b", "a&b", "dns.test");
    expect(xml).toContain("<string>com.apple.dnsSettings.managed</string>");
    expect(xml).toContain("<string>HTTPS</string>");
    expect(xml).toContain("https://dns.test/dns-query/a&amp;b");
    expect(xml).not.toContain("a&b<");
  });
});
