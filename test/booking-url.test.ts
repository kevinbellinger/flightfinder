import assert from "node:assert/strict";
import { test } from "node:test";
import { cabinCorrectBookingUrl } from "../src/booking-url.js";

test("rewrites the Google Flights cabin field without changing other fields", () => {
  const original = Buffer.from([0x08, 0x1c, 0x48, 0x01, 0x70, 0x01]).toString(
    "base64url",
  );
  const result = cabinCorrectBookingUrl(
    `https://www.google.com/travel/flights/booking?tfs=${original}&curr=NOK`,
    "BUSINESS",
  );
  assert.ok(result);
  const token = new URL(result).searchParams.get("tfs");
  assert.deepEqual([...Buffer.from(token ?? "", "base64url")], [
    0x08, 0x1c, 0x48, 0x03, 0x70, 0x01,
  ]);
  assert.equal(new URL(result).searchParams.get("curr"), "NOK");
});

test("suppresses malformed premium Google links and rejects unsafe URLs", () => {
  assert.equal(
    cabinCorrectBookingUrl(
      "https://www.google.com/travel/flights/booking?tfs=invalid",
      "FIRST",
    ),
    null,
  );
  assert.equal(cabinCorrectBookingUrl("javascript:alert(1)", "BUSINESS"), null);
  assert.equal(
    cabinCorrectBookingUrl("https://airline.example/book/123", "FIRST"),
    "https://airline.example/book/123",
  );
});
