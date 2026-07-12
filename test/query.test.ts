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
  queryIntentToRequest,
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

test("understands common route, cabin, date, duration, passenger, and stop phrases", () => {
  const intent = parseFreeTextQuery(
    "lie-flat return London to Tokyo around 15 March 2027 for two weeks, 2 adults, max one stop",
  );
  assert.deepEqual(intent.origins, ["LHR", "LGW"]);
  assert.deepEqual(intent.destinations, ["HND", "NRT"]);
  assert.equal(intent.cabin, "BUSINESS");
  assert.deepEqual(intent.departureWindow, {
    start: "2027-03-12",
    end: "2027-03-18",
  });
  assert.deepEqual(intent.stayNights, { min: 14, max: 14, step: 1 });
  assert.deepEqual(intent.passengers, { adults: 2, children: 0 });
  assert.equal(intent.maxStops, 1);

  const request = queryIntentToRequest(intent);
  assert.equal(request.passengers.adults, 2);
  assert.equal(request.constraints.max_stops_per_direction, 1);
});

test("supports global regions, natural date ranges, children, and nonstop requests", () => {
  const intent = parseFreeTextQuery(
    "coach flying from New York to Cape Town between 10 and 20 March 2027 for 1-2 weeks, 2 adults and 1 child, nonstop",
  );
  assert.deepEqual(intent.origins, ["JFK", "EWR"]);
  assert.deepEqual(intent.destinations, ["CPT"]);
  assert.equal(intent.cabin, "ECONOMY");
  assert.deepEqual(intent.departureWindow, {
    start: "2027-03-10",
    end: "2027-03-20",
  });
  assert.deepEqual(intent.stayNights, { min: 7, max: 14, step: 1 });
  assert.deepEqual(intent.passengers, { adults: 2, children: 1 });
  assert.equal(intent.maxStops, 0);

  assert.deepEqual(
    applyClarification({}, "destinations", "the Middle East").destinations,
    ["DXB", "AUH", "DOH", "IST", "RUH", "JED", "TLV"],
  );
});

test("does not confuse first-week date language with First cabin", () => {
  const intent = parseFreeTextQuery(
    "return from Oslo to Singapore in the first week of March 2027 for a fortnight",
  );
  assert.equal(intent.cabin, undefined);
  assert.deepEqual(intent.departureWindow, {
    start: "2027-03-01",
    end: "2027-03-07",
  });
  assert.deepEqual(intent.stayNights, { min: 14, max: 14, step: 1 });
});

test("prioritizes known regions and cities over code-like words", () => {
  assert.deepEqual(applyClarification({}, "destinations", "USA").destinations, [
    "JFK", "EWR", "LAX", "SFO", "ORD", "MIA", "YYZ", "YVR",
  ]);
  assert.deepEqual(applyClarification({}, "origins", "NYC").origins, ["JFK", "EWR"]);
  assert.deepEqual(applyClarification({}, "destinations", "Rio").destinations, ["GIG"]);
});

test("does not confuse business travel purpose with Business cabin", () => {
  assert.equal(
    parseFreeTextQuery(
      "economical flights from London to Tokyo in March 2027 for a business trip",
    ).cabin,
    undefined,
  );
  assert.equal(
    parseFreeTextQuery("business return from London to Tokyo in March 2027").cabin,
    "BUSINESS",
  );
  assert.equal(
    parseFreeTextQuery("economy from London to Tokyo with up to 5 stops").maxStops,
    3,
  );
});

test("extracts airline and alliance inclusion and exclusion phrases", () => {
  const intent = parseFreeTextQuery(
    "business from London to Tokyo in March 2027 for two weeks on Oneworld, with British Airways, avoid Emirates and without Star Alliance",
  );
  assert.deepEqual(intent.airlines, { include: ["BA"], exclude: ["EK"] });
  assert.deepEqual(intent.alliances, {
    include: ["ONEWORLD"],
    exclude: ["STAR_ALLIANCE"],
  });
  const request = queryIntentToRequest(intent);
  assert.deepEqual(request.airlines, { include: ["BA"], exclude: ["EK"] });
  assert.deepEqual(request.alliances, {
    include: ["ONEWORLD"],
    exclude: ["STAR_ALLIANCE"],
  });
});
