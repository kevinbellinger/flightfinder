import type { Itinerary, SearchOutput } from "./domain.js";

export function summarizeItinerary(itinerary: Itinerary | null) {
  if (!itinerary) return null;
  const fareAmount = itinerary.resolvedPrice ?? itinerary.displayedPrice;
  return {
    route: `${itinerary.origin}-${itinerary.destination}`,
    departure: itinerary.departure,
    return: itinerary.return,
    cabin: itinerary.cabin,
    fare: {
      amount: fareAmount,
      currency: itinerary.currency,
      status: itinerary.resolvedPrice == null ? "displayed" : "resolved",
    },
    costModel: {
      generalizedCost: itinerary.cost?.generalizedCost ?? null,
      airportCosts: itinerary.cost?.airportCosts ?? null,
      timeCost: itinerary.cost?.timeCost ?? null,
      stopPenalty: itinerary.cost?.stopPenalty ?? null,
      selfTransferPenalty: itinerary.cost?.selfTransferPenalty ?? null,
    },
    durationMinutes: itinerary.totalDurationMinutes,
    stops: itinerary.totalStops,
    mixedCabin: itinerary.mixedCabin,
    airlines: [
      ...new Set(
        itinerary.directions.flatMap((direction) =>
          direction.segments.map((segment) => segment.airline),
        ),
      ),
    ],
    bookingUrl: itinerary.bookingUrl,
    valueSignal: itinerary.valueSignal,
  };
}

export function compactOutput(
  output: SearchOutput,
  fullResultsFile = `.flightfinder/results/${output.runId}.json`,
) {
  return {
    runId: output.runId,
    provider: output.provider,
    generatedAt: output.generatedAt,
    results: {
      cheapestFare: summarizeItinerary(output.recommendations.cheapestFare),
      cheapestVerifiedFare: summarizeItinerary(output.recommendations.cheapestVerified),
      bestFareByCabin: Object.fromEntries(
        Object.entries(output.recommendations.bestByCabin).map(([cabin, itinerary]) => [
          cabin,
          summarizeItinerary(itinerary ?? null),
        ]),
      ),
      bestGeneralizedCost: summarizeItinerary(output.recommendations.bestOverall),
      shortest: summarizeItinerary(output.recommendations.shortest),
      goodValueFares: output.recommendations.anomalies.map(summarizeItinerary),
    },
    candidateCount: output.candidates.length,
    coverage: output.coverage,
    fullResultsFile,
    disclaimer: output.disclaimer,
  };
}

export type CompactOutput = ReturnType<typeof compactOutput>;
