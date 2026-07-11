import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary } from "../src/domain.js";
import { paretoFrontier } from "../src/ranking.js";

function itinerary(id: string, price: number, duration: number): Itinerary {
  return {
    id,
    origin: "OSL",
    destination: "LHR",
    departure: "2027-03-01",
    return: "2027-03-05",
    cabin: "ECONOMY",
    reconnaissancePrice: null,
    provider: "fixture",
    observedAt: new Date().toISOString(),
    directions: [],
    offers: [],
    displayedPrice: price,
    resolvedPrice: price,
    currency: "NOK",
    bookingUrl: null,
    verificationError: null,
    totalDurationMinutes: duration,
    totalStops: 0,
    selfTransfer: false,
    mixedCabin: false,
    cost: {
      fare: price,
      airportCosts: 0,
      timeCost: 0,
      stopPenalty: 0,
      selfTransferPenalty: 0,
      knownMonetaryCost: price,
      generalizedCost: price,
      unknownComponents: [],
    },
    valueSignal: null,
    providerReference: id,
  };
}

test("pareto frontier removes candidates that are slower and more expensive", () => {
  const frontier = paretoFrontier([
    itinerary("balanced", 1_000, 500),
    itinerary("dominated", 1_200, 600),
    itinerary("fast", 1_400, 300),
  ]);
  assert.deepEqual(
    frontier.map((item) => item.id).sort(),
    ["balanced", "fast"],
  );
});
