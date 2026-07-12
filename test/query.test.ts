import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyClarification,
  clarifyQuery,
  MAJOR_ASIAN_AIRPORTS,
  MAJOR_ASIAN_CAPITAL_AIRPORTS,
  MAJOR_AUSTRALIAN_AIRPORTS,
  MAJOR_EUROPEAN_AIRPORTS,
  MAJOR_SOUTHEAST_ASIAN_AIRPORTS,
  nextClarification,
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

test("understands major Southeast Asian destinations", () => {
  const intent = parseFreeTextQuery(
    "Cheapest business class return flight to a major SE Asian destination in March 2027, departing from a major European airport",
  );
  assert.deepEqual(intent.origins, MAJOR_EUROPEAN_AIRPORTS);
  assert.deepEqual(intent.destinations, MAJOR_SOUTHEAST_ASIAN_AIRPORTS);
  assert.ok(intent.destinations.includes("KTI"));
  assert.equal(intent.destinations.includes("PNH"), false);
  assert.equal(intent.cabin, "BUSINESS");
  assert.deepEqual(intent.departureWindow, {
    start: "2027-03-01",
    end: "2027-03-31",
  });
  assert.equal(nextClarification(intent)?.field, "stayNights");
});

test("resolves city names in queries and clarification answers", () => {
  const intent = parseFreeTextQuery(
    "business return from London to Bangkok in March 2027 for 12 nights",
  );
  assert.deepEqual(intent.origins, ["LHR", "LGW"]);
  assert.deepEqual(intent.destinations, ["BKK"]);

  const clarified = applyClarification(
    {},
    "destinations",
    "Bangkok, Singapore and Kuala Lumpur",
  );
  assert.deepEqual(clarified.destinations, ["BKK", "SIN", "KUL"]);
  assert.deepEqual(
    applyClarification({}, "destinations", "Asian capitals").destinations,
    MAJOR_ASIAN_CAPITAL_AIRPORTS,
  );
});

test("narrows qualified month windows and resolves major Asia-wide airports", () => {
  const intent = parseFreeTextQuery(
    "Cheapest business class return flight to a major Asian airport in mid-March 2027, departing from a major European airport",
  );
  assert.deepEqual(intent.destinations, MAJOR_ASIAN_AIRPORTS);
  assert.deepEqual(intent.departureWindow, {
    start: "2027-03-11",
    end: "2027-03-20",
  });
  assert.equal(nextClarification(intent)?.field, "stayNights");

  assert.deepEqual(
    parseFreeTextQuery("economy from Oslo to Singapore in early April 2027").departureWindow,
    { start: "2027-04-01", end: "2027-04-10" },
  );
  assert.deepEqual(
    parseFreeTextQuery("economy from Oslo to Singapore in late February 2027").departureWindow,
    { start: "2027-02-21", end: "2027-02-28" },
  );
});
