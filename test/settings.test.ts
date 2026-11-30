import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, sanitiseSettings, type Settings } from "../src/settings";

describe("sanitiseSettings", () => {
  it("keeps defaults valid", () => {
    expect(sanitiseSettings(DEFAULT_SETTINGS)).toEqual(DEFAULT_SETTINGS);
    expect(DEFAULT_SETTINGS.lists).toContain("hagezi-pro");
  });

  it("repairs bad values", () => {
    const out = sanitiseSettings({
      lists: "x",
      allow: ["B.com", "a.com", "a.com", 5],
      deny: null,
      blockMode: "weird",
      upstream: "evil",
      logAllowed: undefined,
      retentionDays: -3,
    } as unknown as Settings);
    expect(out).toEqual({
      lists: [],
      allow: ["a.com", "b.com"],
      deny: [],
      blockMode: "null-ip",
      upstream: "cloudflare",
      logAllowed: true,
      retentionDays: 1,
    });
  });
});
