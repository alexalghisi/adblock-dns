import { describe, expect, it } from "vitest";
import {
  base64UrlDecode,
  buildBlockedResponse,
  DnsParseError,
  encodeQuery,
  parseQuestion,
  TYPE_A,
  TYPE_AAAA,
  TYPE_HTTPS,
} from "../src/dns";

describe("parseQuestion", () => {
  it("reads id, lower-cased name and type", () => {
    const q = parseQuestion(encodeQuery("Ads.Example.COM", TYPE_AAAA, 0x1234));
    expect(q).toMatchObject({ id: 0x1234, name: "ads.example.com", type: TYPE_AAAA });
  });

  it("rejects short or malformed messages", () => {
    expect(() => parseQuestion(new Uint8Array(5))).toThrow(DnsParseError);
    const truncated = encodeQuery("example.com").subarray(0, 18);
    expect(() => parseQuestion(truncated)).toThrow(DnsParseError);
  });

  it("rejects messages without a question", () => {
    const message = encodeQuery("example.com");
    message[5] = 0;
    expect(() => parseQuestion(message)).toThrow("no question");
  });
});

describe("buildBlockedResponse", () => {
  const answerRdata = (response: Uint8Array, length: number) => response.subarray(response.length - length);

  it("answers A with 0.0.0.0 in null-ip mode", () => {
    const query = encodeQuery("doubleclick.net", TYPE_A, 42);
    const response = buildBlockedResponse(query, parseQuestion(query), "null-ip");
    const view = new DataView(response.buffer);
    expect(view.getUint16(0)).toBe(42);
    expect(response[2] & 0x80).toBe(0x80); // QR
    expect(response[2] & 0x01).toBe(0x01); // RD copied
    expect(response[3]).toBe(0x80); // RA, NOERROR
    expect(view.getUint16(6)).toBe(1); // ANCOUNT
    expect([...answerRdata(response, 4)]).toEqual([0, 0, 0, 0]);
  });

  it("answers AAAA with ::", () => {
    const query = encodeQuery("doubleclick.net", TYPE_AAAA);
    const response = buildBlockedResponse(query, parseQuestion(query), "null-ip");
    expect(new DataView(response.buffer).getUint16(6)).toBe(1);
    expect(answerRdata(response, 16).every((b) => b === 0)).toBe(true);
  });

  it("returns an empty NOERROR answer for other types", () => {
    const query = encodeQuery("doubleclick.net", TYPE_HTTPS);
    const response = buildBlockedResponse(query, parseQuestion(query), "null-ip");
    expect(response[3] & 0x0f).toBe(0);
    expect(new DataView(response.buffer).getUint16(6)).toBe(0);
    expect(response.length).toBe(query.length);
  });

  it("returns NXDOMAIN in nxdomain mode", () => {
    const query = encodeQuery("doubleclick.net", TYPE_A);
    const response = buildBlockedResponse(query, parseQuestion(query), "nxdomain");
    expect(response[3] & 0x0f).toBe(3);
    expect(new DataView(response.buffer).getUint16(6)).toBe(0);
  });

  it("keeps the question so the response parses back", () => {
    const query = encodeQuery("a.b.example.org", TYPE_A, 7);
    const response = buildBlockedResponse(query, parseQuestion(query), "null-ip");
    expect(parseQuestion(response)).toMatchObject({ id: 7, name: "a.b.example.org", type: TYPE_A });
  });
});

describe("base64UrlDecode", () => {
  it("decodes unpadded base64url as used by RFC 8484 GET", () => {
    const query = encodeQuery("example.com");
    const encoded = btoa(String.fromCharCode(...query))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    expect([...base64UrlDecode(encoded)]).toEqual([...query]);
  });
});
