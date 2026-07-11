import type { Itinerary } from "./domain.js";
import type { SearchRequest } from "./schema.js";

function priceOf(itinerary: Itinerary): number {
  return itinerary.resolvedPrice ?? itinerary.displayedPrice ?? Number.POSITIVE_INFINITY;
}

export function applyCosts(itinerary: Itinerary, request: SearchRequest): Itinerary {
  const fare = priceOf(itinerary);
  if (!Number.isFinite(fare)) return itinerary;
  const airportCosts =
    (request.cost_model.airport_costs[itinerary.origin] ?? 0) +
    (request.cost_model.airport_costs[itinerary.destination] ?? 0);
  const timeCost =
    (itinerary.totalDurationMinutes / 60) * request.cost_model.value_of_time_per_hour;
  const stopPenalty = itinerary.totalStops * request.cost_model.stop_penalty;
  const selfTransferPenalty = itinerary.selfTransfer
    ? request.cost_model.self_transfer_penalty
    : 0;
  return {
    ...itinerary,
    cost: {
      fare,
      airportCosts,
      timeCost,
      stopPenalty,
      selfTransferPenalty,
      knownMonetaryCost: fare + airportCosts,
      generalizedCost: fare + airportCosts + timeCost + stopPenalty + selfTransferPenalty,
      unknownComponents: ["baggage fees", "seat fees"],
    },
  };
}

function dominates(left: Itinerary, right: Itinerary): boolean {
  if (!left.cost || !right.cost) return false;
  const leftValues = [
    left.cost.knownMonetaryCost,
    left.totalDurationMinutes,
    left.totalStops,
    left.selfTransfer ? 1 : 0,
    left.resolvedPrice == null ? 1 : 0,
  ];
  const rightValues = [
    right.cost.knownMonetaryCost,
    right.totalDurationMinutes,
    right.totalStops,
    right.selfTransfer ? 1 : 0,
    right.resolvedPrice == null ? 1 : 0,
  ];
  return (
    leftValues.every((value, index) => value <= (rightValues[index] ?? value)) &&
    leftValues.some((value, index) => value < (rightValues[index] ?? value))
  );
}

export function paretoFrontier(itineraries: Itinerary[]): Itinerary[] {
  return itineraries
    .filter((candidate) => !itineraries.some((other) => other.id !== candidate.id && dominates(other, candidate)))
    .sort(
      (left, right) =>
        (left.cost?.generalizedCost ?? Number.POSITIVE_INFINITY) -
        (right.cost?.generalizedCost ?? Number.POSITIVE_INFINITY),
    );
}

export function deduplicate(itineraries: Itinerary[]): Itinerary[] {
  const byId = new Map<string, Itinerary>();
  for (const itinerary of itineraries) {
    const prior = byId.get(itinerary.id);
    if (!prior) {
      byId.set(itinerary.id, itinerary);
      continue;
    }
    const mergedOffers = [...prior.offers, ...itinerary.offers].filter(
      (offer, index, offers) =>
        offers.findIndex(
          (candidate) =>
            candidate.seller === offer.seller &&
            candidate.price === offer.price &&
            candidate.currency === offer.currency,
        ) === index,
    );
    byId.set(itinerary.id, {
      ...prior,
      offers: mergedOffers,
      displayedPrice: Math.min(
        prior.displayedPrice ?? Number.POSITIVE_INFINITY,
        itinerary.displayedPrice ?? Number.POSITIVE_INFINITY,
      ),
    });
  }
  return [...byId.values()];
}

export function recommendations(itineraries: Itinerary[]) {
  const priced = itineraries.filter((item) => item.cost != null);
  const byFare = [...priced].sort(
    (left, right) =>
      priceOf(left) - priceOf(right),
  );
  const verified = byFare.filter((item) => item.resolvedPrice != null);
  const byOverall = [...priced].sort(
    (left, right) =>
      (left.cost?.generalizedCost ?? Number.POSITIVE_INFINITY) -
      (right.cost?.generalizedCost ?? Number.POSITIVE_INFINITY),
  );
  const byDuration = [...priced].sort(
    (left, right) => left.totalDurationMinutes - right.totalDurationMinutes,
  );
  const bestByCabin = Object.fromEntries(
    [...new Set(priced.map((item) => item.cabin))].map((cabin) => [
      cabin,
      byFare.find((item) => item.cabin === cabin),
    ]),
  );
  return {
    cheapestFare: byFare[0] ?? null,
    cheapestVerified: verified[0] ?? null,
    bestOverall: byOverall[0] ?? null,
    shortest: byDuration[0] ?? null,
    bestByCabin,
    paretoFrontier: paretoFrontier(priced).slice(0, 10),
    anomalies: priced.filter(
      (item) =>
        item.valueSignal?.classification === "strong_anomaly" ||
        item.valueSignal?.classification === "good_value",
    ),
  };
}
