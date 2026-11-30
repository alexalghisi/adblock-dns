import { describe, expect, it } from "vitest";
import { checkPassword, createSessionCookie, isAuthenticated } from "../src/auth";

const withCookie = (cookie: string) => new Request("https://x.test/", { headers: { cookie: cookie.split(";")[0] } });

describe("sessions", () => {
  it("accepts a fresh cookie signed with the same secret", async () => {
    expect(await isAuthenticated(withCookie(await createSessionCookie("s3cret")), "s3cret")).toBe(true);
  });

  it("rejects other secrets, expired and tampered cookies", async () => {
    const cookie = await createSessionCookie("s3cret");
    expect(await isAuthenticated(withCookie(cookie), "other")).toBe(false);
    expect(await isAuthenticated(withCookie(cookie), "s3cret", Date.now() + 31 * 24 * 3600_000)).toBe(false);
    expect(await isAuthenticated(withCookie(cookie.replace(/session=\d+/, "session=9999999999")), "s3cret")).toBe(
      false,
    );
    expect(await isAuthenticated(new Request("https://x.test/"), "s3cret")).toBe(false);
    expect(await isAuthenticated(withCookie(cookie), undefined)).toBe(false);
  });

  it("checks passwords", async () => {
    expect(await checkPassword("pw", "pw")).toBe(true);
    expect(await checkPassword("pw2", "pw")).toBe(false);
    expect(await checkPassword(123, "pw")).toBe(false);
  });
});
