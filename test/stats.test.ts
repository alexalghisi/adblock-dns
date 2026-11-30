import { describe, expect, it } from "vitest";
import { hourOf, StatsBuffer } from "../src/stats";

/** Captures prepared statements instead of talking to D1. */
function fakeDb() {
  const bound: { sql: string; params: unknown[] }[] = [];
  const db = {
    prepare(sql: string) {
      return { bind: (...params: unknown[]) => (bound.push({ sql, params }), { sql, params }) };
    },
  };
  return { db: db as unknown as D1Database, bound };
}

describe("StatsBuffer", () => {
  const at = Date.UTC(2026, 0, 1, 10, 30);

  it("aggregates per hour, device and domain", () => {
    const buffer = new StatsBuffer();
    buffer.record({ device: "iphone", domain: "ads.test", blocked: true, reason: "hagezi-pro", at }, true);
    buffer.record({ device: "iphone", domain: "ads.test", blocked: true, reason: "hagezi-pro", at: at + 1000 }, true);
    buffer.record({ device: "iphone", domain: "ok.test", blocked: false, reason: null, at }, true);
    const { db, bound } = fakeDb();
    expect(buffer.drain(db)).toHaveLength(3);
    const hourly = bound.find((b) => b.sql.includes("INTO hourly"))!;
    expect(hourly.params).toEqual([hourOf(at), "iphone", 3, 2]);
    const ads = bound.find((b) => b.params[2] === "ads.test")!;
    expect(ads.params).toEqual([hourOf(at), "iphone", "ads.test", 1, "hagezi-pro", 2, at + 1000]);
    expect(buffer.drain(db)).toHaveLength(0);
  });

  it("skips allowed domains when logAllowed is off but still counts them", () => {
    const buffer = new StatsBuffer();
    buffer.record({ device: "tv", domain: "ok.test", blocked: false, reason: null, at }, false);
    const { db, bound } = fakeDb();
    buffer.drain(db);
    expect(bound).toHaveLength(1);
    expect(bound[0].params).toEqual([hourOf(at), "tv", 1, 0]);
  });

  it("flushes on size or age", () => {
    const buffer = new StatsBuffer();
    expect(buffer.shouldFlush()).toBe(false);
    buffer.record({ device: "d", domain: "x.test", blocked: false, reason: null, at }, true);
    expect(buffer.shouldFlush()).toBe(false);
    expect(buffer.shouldFlush(Date.now() + 4 * 60_000)).toBe(true);
  });
});
