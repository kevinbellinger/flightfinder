import assert from "node:assert/strict";
import { test } from "node:test";
import { parseSearchRequest } from "../src/schema.js";

function future(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

test("normalizes a valid exact-date request", () => {
  const request = parseSearchRequest({
    origins: ["osl", "OSL"],
    destinations: ["lhr"],
    trip: {
      type: "round_trip",
      dates: {
        mode: "exact",
        pairs: [{ departure: future(30), return: future(35) }],
      },
    },
    cabins: ["ECONOMY", "ECONOMY"],
    airlines: { include: ["ba", "BA"], exclude: ["lh"] },
    alliances: { include: ["ONEWORLD"], exclude: [] },
    cost_model: { airport_costs: { osl: 250 } },
  });
  assert.deepEqual(request.origins, ["OSL"]);
  assert.equal(request.search_budget.max_operations, 60);
  assert.equal(request.passengers.adults, 1);
  assert.deepEqual(request.airlines, { include: ["BA"], exclude: ["LH"] });
  assert.deepEqual(request.alliances.include, ["ONEWORLD"]);
  assert.deepEqual(request.cost_model.airport_costs, { OSL: 250 });
});

test("rejects overlapping airports and reversed dates", () => {
  assert.throws(() =>
    parseSearchRequest({
      origins: ["OSL"],
      destinations: ["OSL"],
      trip: {
        type: "round_trip",
        dates: {
          mode: "exact",
          pairs: [{ departure: future(35), return: future(30) }],
        },
      },
      cabins: ["ECONOMY"],
    }),
  );
});

test("rejects contradictory airline and alliance filters", () => {
  assert.throws(() =>
    parseSearchRequest({
      origins: ["OSL"],
      destinations: ["LHR"],
      trip: {
        type: "round_trip",
        dates: {
          mode: "exact",
          pairs: [{ departure: future(30), return: future(35) }],
        },
      },
      cabins: ["BUSINESS"],
      airlines: { include: ["BA"], exclude: ["BA"] },
      alliances: { include: ["ONEWORLD"], exclude: ["ONEWORLD"] },
    }),
  );
});

test("rejects impossible calendar dates and unsupported passenger groups", () => {
  assert.throws(() =>
    parseSearchRequest({
      origins: ["OSL"],
      destinations: ["LHR"],
      trip: {
        type: "round_trip",
        dates: {
          mode: "exact",
          pairs: [{ departure: "2027-02-30", return: "2027-03-05" }],
        },
      },
      cabins: ["ECONOMY"],
    }),
  );
  assert.throws(() =>
    parseSearchRequest({
      origins: ["OSL"],
      destinations: ["LHR"],
      trip: {
        type: "round_trip",
        dates: {
          mode: "exact",
          pairs: [{ departure: future(30), return: future(35) }],
        },
      },
      cabins: ["ECONOMY"],
      passengers: {
        adults: 1,
        children: 7,
        infants_in_seat: 1,
        infants_on_lap: 2,
      },
    }),
  );
});
