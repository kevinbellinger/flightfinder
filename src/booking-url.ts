import type { Cabin } from "./domain.js";

const CABIN_VALUE: Record<Cabin, number> = {
  ECONOMY: 1,
  PREMIUM_ECONOMY: 2,
  BUSINESS: 3,
  FIRST: 4,
};

function readVarint(buffer: Buffer, start: number): { value: bigint; end: number } {
  let value = 0n;
  let shift = 0n;
  for (let index = start; index < buffer.length && shift <= 63n; index++) {
    const byte = buffer[index]!;
    value |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value, end: index + 1 };
    shift += 7n;
  }
  throw new Error("Invalid protobuf varint");
}

function encodeVarint(value: number): Buffer {
  const bytes: number[] = [];
  let remaining = BigInt(value);
  do {
    const next = Number(remaining & 0x7fn);
    remaining >>= 7n;
    bytes.push(remaining === 0n ? next : next | 0x80);
  } while (remaining !== 0n);
  return Buffer.from(bytes);
}

function rewriteCabinField(token: string, cabin: Cabin): string {
  const payload = Buffer.from(token, "base64url");
  const chunks: Buffer[] = [];
  let cursor = 0;
  let replaced = false;
  while (cursor < payload.length) {
    const fieldStart = cursor;
    const key = readVarint(payload, cursor);
    cursor = key.end;
    const fieldNumber = Number(key.value >> 3n);
    const wireType = Number(key.value & 7n);
    if (wireType === 0) {
      const fieldValue = readVarint(payload, cursor);
      cursor = fieldValue.end;
      if (fieldNumber === 9) {
        chunks.push(payload.subarray(fieldStart, key.end), encodeVarint(CABIN_VALUE[cabin]));
        replaced = true;
      } else {
        chunks.push(payload.subarray(fieldStart, cursor));
      }
      continue;
    }
    if (wireType === 1) {
      cursor += 8;
    } else if (wireType === 2) {
      const length = readVarint(payload, cursor);
      cursor = length.end + Number(length.value);
    } else if (wireType === 5) {
      cursor += 4;
    } else {
      throw new Error(`Unsupported protobuf wire type: ${wireType}`);
    }
    if (cursor > payload.length) throw new Error("Truncated protobuf field");
    chunks.push(payload.subarray(fieldStart, cursor));
  }
  if (!replaced) throw new Error("Cabin field is missing from Google Flights token");
  return Buffer.concat(chunks).toString("base64url");
}

export function cabinCorrectBookingUrl(value: string | null, cabin: Cabin): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const isGoogleBooking =
      /(^|\.)google\.[a-z.]+$/i.test(url.hostname) &&
      url.pathname.startsWith("/travel/flights/booking");
    if (!isGoogleBooking) return url.href;
    const token = url.searchParams.get("tfs");
    if (!token) return cabin === "ECONOMY" ? url.href : null;
    url.searchParams.set("tfs", rewriteCabinField(token, cabin));
    return url.href;
  } catch {
    return null;
  }
}
