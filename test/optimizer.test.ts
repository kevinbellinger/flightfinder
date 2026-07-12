import assert from "node:assert/strict";
import { test } from "node:test";
import { optimizeFlights } from "../src/optimizer.js";
import { buildSearchPlan } from "../src/planner.js";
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

test("uses a tiny operation budget for discovery instead of reserving impossible verification", async () => {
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
    search_budget: {
      max_operations: 1,
      max_parallel_searches: 1,
      max_date_candidates: 1,
      results_per_search: 1,
      verify_top: 5,
    },
  });
  const store = new ObservationStore(":memory:");
  try {
    const output = await optimizeFlights(request, new FixtureFlightProvider(), store);
    assert.equal(output.coverage.plannedSearchTasks, 1);
    assert.equal(output.coverage.verificationOperations, 0);
    assert.equal(output.candidates.length, 1);
  } finally {
    store.close();
  }
});

test("uses a one-operation flexible budget for a fallback search", async () => {
  class NoDiscoveryProvider extends FixtureFlightProvider {
    override async discoverDates(): Promise<never> {
      throw new Error("date discovery should not run");
    }
  }
  const request = parseSearchRequest({
    origins: ["OSL"],
    destinations: ["LHR"],
    trip: {
      type: "round_trip",
      dates: {
        mode: "flexible",
        departure_window: { start: future(30), end: future(35) },
        stay_nights: { min: 5, max: 5, step: 1 },
      },
    },
    cabins: ["ECONOMY"],
    search_budget: {
      max_operations: 1,
      max_parallel_searches: 1,
      max_date_candidates: 1,
      results_per_search: 1,
      verify_top: 1,
    },
  });
  const store = new ObservationStore(":memory:");
  try {
    const output = await optimizeFlights(request, new NoDiscoveryProvider(), store);
    assert.equal(output.coverage.dateDiscoveryOperations, 0);
    assert.equal(output.coverage.plannedSearchTasks, 1);
    assert.equal(output.candidates.length, 1);
  } finally {
    store.close();
  }
});

test("returns candidates when a provider rejects booking verification", async () => {
  class RejectingVerificationProvider extends FixtureFlightProvider {
    override async verify(): Promise<never> {
      throw new Error("temporary verification outage");
    }
  }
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
    search_budget: {
      max_operations: 2,
      max_parallel_searches: 1,
      max_date_candidates: 1,
      results_per_search: 1,
      verify_top: 1,
    },
  });
  const store = new ObservationStore(":memory:");
  try {
    const output = await optimizeFlights(
      request,
      new RejectingVerificationProvider(),
      store,
    );
    assert.equal(output.candidates.length, 1);
    assert.match(output.candidates[0]?.verificationError ?? "", /temporary verification outage/);
    assert.equal(output.coverage.verificationOperations, 1);
    assert.ok(output.coverage.errors.some((error) => error.includes("/verification")));
  } finally {
    store.close();
  }
});

test("balances verification across requested cabins", async () => {
  class TrackingProvider extends FixtureFlightProvider {
    readonly verifiedCabins: string[] = [];

    override async verify(itinerary: Parameters<FixtureFlightProvider["verify"]>[0]) {
      this.verifiedCabins.push(itinerary.cabin);
      return super.verify(itinerary);
    }
  }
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
    cabins: ["ECONOMY", "BUSINESS"],
    search_budget: {
      max_operations: 4,
      max_parallel_searches: 1,
      max_date_candidates: 1,
      results_per_search: 2,
      verify_top: 2,
    },
  });
  const provider = new TrackingProvider();
  const store = new ObservationStore(":memory:");
  try {
    await optimizeFlights(request, provider, store);
    assert.deepEqual(provider.verifiedCabins, ["ECONOMY", "BUSINESS"]);
  } finally {
    store.close();
  }
});

test("allocates flexible search tasks across date candidates before repeating routes", async () => {
  class PredictableDiscoveryProvider extends FixtureFlightProvider {
    override async discoverDates(request: Parameters<FixtureFlightProvider["discoverDates"]>[0]) {
      return Array.from({ length: 4 }, (_, index) => ({
        departure: future(30 + index),
        return: future(30 + index + request.stayNights),
        price: 1_000 + index * 100 + request.stayNights,
        currency: request.currency,
      }));
    }
  }
  const request = parseSearchRequest({
    origins: ["LHR", "CDG"],
    destinations: ["SIN", "BKK", "KUL", "CGK"],
    trip: {
      type: "round_trip",
      dates: {
        mode: "flexible",
        departure_window: { start: future(30), end: future(33) },
        stay_nights: { min: 5, max: 6, step: 1 },
      },
    },
    cabins: ["BUSINESS"],
    search_budget: {
      max_operations: 10,
      max_parallel_searches: 1,
      max_date_candidates: 4,
      results_per_search: 1,
      verify_top: 1,
    },
  });
  const plan = await buildSearchPlan(request, new PredictableDiscoveryProvider());
  assert.equal(plan.tasks.length, 7);
  assert.equal(new Set(plan.tasks.slice(0, 4).map((task) => task.departure)).size, 4);
  assert.equal(new Set(plan.tasks.map((task) => task.departure)).size, 4);
});
