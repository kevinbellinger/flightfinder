import assert from "node:assert/strict";
import { test } from "node:test";
import { optimizeFlights } from "../src/optimizer.js";
import { FixtureFlightProvider } from "../src/provider/fixture.js";
import { parseSearchRequest } from "../src/schema.js";
import { ObservationStore } from "../src/storage.js";

function future(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

test("runs flexible multi-airport optimization end to end", async () => {
  const request = parseSearchRequest({
    origins: ["OSL", "GOT"],
    destinations: ["LHR", "CDG"],
    trip: {
      type: "round_trip",
      dates: {
        mode: "flexible",
        departure_window: { start: future(60), end: future(63) },
        stay_nights: { min: 4, max: 6, step: 2 },
      },
    },
    cabins: ["ECONOMY", "BUSINESS"],
    cost_model: {
      currency: "NOK",
      point_of_sale: "NO",
      language: "en-GB",
      value_of_time_per_hour: 100,
      stop_penalty: 200,
      self_transfer_penalty: 1_000,
      airport_costs: { GOT: 500 },
    },
    search_budget: {
      max_operations: 20,
      max_parallel_searches: 3,
      max_date_candidates: 3,
      results_per_search: 2,
      verify_top: 2,
    },
  });

  const store = new ObservationStore(":memory:");
  try {
    const output = await optimizeFlights(request, new FixtureFlightProvider(), store);
    assert.ok(output.candidates.length > 0);
    assert.ok(output.recommendations.bestOverall);
    assert.equal(output.coverage.failedSearchTasks, 0);
    assert.deepEqual(output.coverage.searchedRoutes.sort(), [
      "OSL,GOT-CDG",
      "OSL,GOT-LHR",
    ]);
    assert.deepEqual(output.coverage.searchedCabins.sort(), ["BUSINESS", "ECONOMY"]);
    assert.ok(output.recommendations.cheapestVerified?.resolvedPrice);
    assert.match(output.disclaimer, /bounded search/);
  } finally {
    store.close();
  }
});

test("applies max_total_duration_minutes to the full round trip", async () => {
  const request = parseSearchRequest({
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
    constraints: {
      max_stops_per_direction: 1,
      max_total_duration_minutes: 900,
      allow_self_transfer: false,
      allow_mixed_cabin: true,
    },
    search_budget: {
      max_operations: 3,
      max_parallel_searches: 1,
      max_date_candidates: 1,
      results_per_search: 1,
      verify_top: 1,
    },
  });
  const store = new ObservationStore(":memory:");
  try {
    const output = await optimizeFlights(request, new FixtureFlightProvider(), store);
    assert.equal(output.candidates.length, 0);
  } finally {
    store.close();
  }
});
