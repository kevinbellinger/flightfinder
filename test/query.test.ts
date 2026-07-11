import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clarifyQuery,
  MAJOR_AUSTRALIAN_AIRPORTS,
  MAJOR_EUROPEAN_AIRPORTS,
  parseFreeTextQuery,
} from "../src/query.js";

const example =
  "cheapest first class return flight to a major Australian airport in March 2027, departing from a major European airport";

test("extracts regions, cabin, and month from a natural-language request", () => {
  const intent = parseFreeTextQuery(example);
  assert.deepEqual(intent.origins, MAJOR_EUROPEAN_AIRPORTS);
  assert.deepEqual(intent.destinations, MAJOR_AUSTRALIAN_AIRPORTS);
  assert.equal(intent.cabin, "FIRST");
  assert.deepEqual(intent.departureWindow, {
    start: "2027-03-01",
    end: "2027-03-31",
  });
  assert.equal(intent.stayNights, undefined);
});

test("asks only for missing trip length and returns a valid request", async () => {
  const questions: string[] = [];
  const answers = ["12-20 nights"];
  const request = await clarifyQuery(example, async (question) => {
    questions.push(question);
    return answers.shift() ?? "";
  });
  assert.equal(questions.length, 1);
  assert.match(questions[0] ?? "", /Trip length/);
  assert.deepEqual(request.trip.dates, {
    mode: "flexible",
    departure_window: { start: "2027-03-01", end: "2027-03-31" },
    stay_nights: { min: 12, max: 20, step: 1 },
  });
});
