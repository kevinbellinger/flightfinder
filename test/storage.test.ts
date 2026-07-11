import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary } from "../src/domain.js";
import { ObservationStore } from "../src/storage.js";

function future(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function candidate(id: string, price: number): Itinerary {
  return {
    id,
    origin: "OSL",
    destination: "LHR",
    departure: future(90),
    return: future(95),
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
    totalDurationMinutes: 600,
    totalStops: 0,
    selfTransfer: false,
    mixedCabin: false,
    cost: null,
    valueSignal: null,
    providerReference: id,
  };
}

test("historical cohorts can identify a verified strong anomaly", () => {
  const store = new ObservationStore(":memory:");
  try {
    for (let index = 0; index < 12; index++) {
      const item = candidate(`normal-${index}`, 1_000 + index * 10);
      store.save("seed", item);
    }
    const signal = store.classify(candidate("deal", 700), []);
    assert.equal(signal.classification, "strong_anomaly");
    assert.equal(signal.confidence, "medium");
    assert.equal(signal.sampleSize, 12);
  } finally {
    store.close();
  }
});
