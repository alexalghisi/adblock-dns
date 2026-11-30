/**
 * Minimal DNS wire-format helpers (RFC 1035) for the parts a filtering
 * resolver needs: reading the question and synthesising a "blocked" answer.
 */

export const TYPE_A = 1;
export const TYPE_AAAA = 28;
export const TYPE_HTTPS = 65;

const RCODE_NXDOMAIN = 3;
const HEADER_LENGTH = 12;
const MAX_NAME_LENGTH = 253;

export interface DnsQuestion {
  id: number;
  name: string;
  type: number;
  /** Offset of the first byte after the question section. */
  questionEnd: number;
}

export class DnsParseError extends Error {}

export function parseQuestion(message: Uint8Array): DnsQuestion {
  if (message.length < HEADER_LENGTH + 5) {
    throw new DnsParseError("message too short");
  }
  const view = new DataView(message.buffer, message.byteOffset, message.byteLength);
  const id = view.getUint16(0);
  const qdcount = view.getUint16(4);
  if (qdcount < 1) {
    throw new DnsParseError("no question");
  }

  const labels: string[] = [];
  let offset = HEADER_LENGTH;
  for (;;) {
    if (offset >= message.length) throw new DnsParseError("truncated name");
    const length = message[offset];
    if (length === 0) {
      offset += 1;
      break;
    }
    if ((length & 0xc0) !== 0) {
      throw new DnsParseError("compressed question names are not supported");
    }
    const start = offset + 1;
    const end = start + length;
    if (end > message.length) throw new DnsParseError("truncated label");
    labels.push(String.fromCharCode(...message.subarray(start, end)).toLowerCase());
    offset = end;
  }

  if (offset + 4 > message.length) throw new DnsParseError("truncated question");
  const name = labels.join(".");
  if (name.length > MAX_NAME_LENGTH) throw new DnsParseError("name too long");

  return { id, name, type: view.getUint16(offset), questionEnd: offset + 4 };
}

export type BlockMode = "null-ip" | "nxdomain";

/**
 * Builds the response sent for a blocked name. In "null-ip" mode A/AAAA
 * queries get 0.0.0.0 / :: (apps fail fast instead of retrying); every other
 * type gets an empty NOERROR answer. In "nxdomain" mode the name simply does
 * not exist.
 */
export function buildBlockedResponse(query: Uint8Array, question: DnsQuestion, mode: BlockMode, ttl = 300): Uint8Array {
  const questionBytes = query.subarray(HEADER_LENGTH, question.questionEnd);
  const answerData =
    mode === "null-ip" && question.type === TYPE_A
      ? new Uint8Array(4)
      : mode === "null-ip" && question.type === TYPE_AAAA
        ? new Uint8Array(16)
        : null;

  const answerLength = answerData ? 12 + answerData.length : 0;
  const out = new Uint8Array(HEADER_LENGTH + questionBytes.length + answerLength);
  const view = new DataView(out.buffer);

  view.setUint16(0, question.id);
  // QR=1, keep opcode + RD from the query; RA=1.
  out[2] = 0x80 | (query[2] & 0x79);
  out[3] = 0x80 | (mode === "nxdomain" ? RCODE_NXDOMAIN : 0);
  view.setUint16(4, 1);
  view.setUint16(6, answerData ? 1 : 0);
  out.set(questionBytes, HEADER_LENGTH);

  if (answerData) {
    let offset = HEADER_LENGTH + questionBytes.length;
    view.setUint16(offset, 0xc00c); // pointer to the question name
    view.setUint16(offset + 2, question.type);
    view.setUint16(offset + 4, 1); // class IN
    view.setUint32(offset + 6, ttl);
    view.setUint16(offset + 10, answerData.length);
    offset += 12;
    out.set(answerData, offset);
  }
  return out;
}

export function base64UrlDecode(input: string): Uint8Array {
  const normalised = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalised + "=".repeat((4 - (normalised.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Encodes a query for tests and the dashboard's "test a domain" tool. */
export function encodeQuery(name: string, type = TYPE_A, id = 0): Uint8Array {
  const labels = name.split(".").filter(Boolean);
  const size = HEADER_LENGTH + labels.reduce((n, l) => n + l.length + 1, 0) + 1 + 4;
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint16(0, id);
  out[2] = 0x01; // RD
  view.setUint16(4, 1);
  let offset = HEADER_LENGTH;
  for (const label of labels) {
    out[offset++] = label.length;
    for (let i = 0; i < label.length; i++) out[offset++] = label.charCodeAt(i);
  }
  out[offset++] = 0;
  view.setUint16(offset, type);
  view.setUint16(offset + 2, 1);
  return out;
}
