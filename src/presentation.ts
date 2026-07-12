import type { Itinerary, SearchOutput } from "./domain.js";
import { cabinCorrectBookingUrl } from "./booking-url.js";
import { itineraryAlliance } from "./alliances.js";

function directionSummary(
  direction: Itinerary["directions"][number],
  index: number,
) {
  const segments = direction.segments.map((segment) => ({
    airline: segment.airline,
    airlineName: segment.airlineName,
    operatingAirline: segment.operatingAirline,
    operatingAirlineName: segment.operatingAirlineName,
    flightNumber: segment.flightNumber,
    operatingFlightNumber: segment.operatingFlightNumber,
    origin: segment.origin,
    originName: segment.originName,
    destination: segment.destination,
    destinationName: segment.destinationName,
    departureTime: segment.departureTime,
    arrivalTime: segment.arrivalTime,
    durationMinutes: segment.durationMinutes,
    aircraft: segment.aircraft,
    legroom: segment.legroom,
    overnight: segment.overnight,
  }));
  return {
    type: index === 0 ? "outbound" : index === 1 ? "return" : `direction_${index + 1}`,
    origin: segments[0]?.origin ?? null,
    destination: segments.at(-1)?.destination ?? null,
    departureTime: segments[0]?.departureTime ?? null,
    arrivalTime: segments.at(-1)?.arrivalTime ?? null,
    durationMinutes: direction.durationMinutes,
    stops: direction.stops,
    via: segments.slice(0, -1).map((segment) => segment.destination),
    selfTransfer: direction.selfTransfer,
    mixedCabin: direction.mixedCabin,
    overnightLayover: direction.overnightLayover,
    segments,
  };
}

export function summarizeItinerary(itinerary: Itinerary | null) {
  if (!itinerary) return null;
  const fareAmount = itinerary.resolvedPrice ?? itinerary.displayedPrice;
  const selectedOffer =
    itinerary.offers.find(
      (offer) =>
        offer.status === "resolved" &&
        itinerary.resolvedPrice != null &&
        offer.price === itinerary.resolvedPrice,
    ) ??
    itinerary.offers.find((offer) => offer.status === "resolved") ??
    itinerary.offers[0] ??
    null;
  const bookingUrl = cabinCorrectBookingUrl(
    selectedOffer?.bookingUrl ?? itinerary.bookingUrl,
    itinerary.cabin,
  );
  const airlineDetails = [
    ...new Map(
      itinerary.directions.flatMap((direction) =>
        direction.segments.map((segment) => [
          segment.airline,
          {
            code: segment.airline,
            name: segment.airlineName ?? segment.airline,
          },
        ] as const),
      ),
    ).values(),
  ];
  const airlineCodes = airlineDetails.map((airline) => airline.code);
  return {
    id: itinerary.id,
    provider: itinerary.provider,
    observedAt: itinerary.observedAt,
    route: `${itinerary.origin}-${itinerary.destination}`,
    origin: itinerary.origin,
    destination: itinerary.destination,
    departure: itinerary.departure,
    return: itinerary.return,
    cabin: itinerary.cabin,
    fare: {
      amount: fareAmount,
      displayedAmount: itinerary.displayedPrice,
      resolvedAmount: itinerary.resolvedPrice,
      currency: itinerary.currency,
      status: itinerary.resolvedPrice == null ? "displayed" : "resolved",
      seller: selectedOffer?.seller ?? null,
      fareName: selectedOffer?.fareName ?? null,
      airlineDirect: selectedOffer?.airlineDirect ?? false,
      verificationFailed: itinerary.verificationError != null,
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
      ...new Set(airlineDetails.map((airline) => airline.name)),
    ],
    airlineCodes,
    airlineDetails,
    alliance: itineraryAlliance(airlineCodes),
    directions: itinerary.directions.map(directionSummary),
    bookingUrl,
    valueSignal: itinerary.valueSignal,
  };
}

function effectiveFare(itinerary: Itinerary): number {
  return itinerary.resolvedPrice ?? itinerary.displayedPrice ?? Number.POSITIVE_INFINITY;
}

function failureReasons(errors: string[]) {
  const timeoutCount = errors.filter((error) => /timed out/i.test(error)).length;
  const unsupportedAirportCount = errors.filter((error) =>
    /unknown IATA airport code/i.test(error),
  ).length;
  const otherCount = errors.length - timeoutCount - unsupportedAirportCount;
  return [
    ...(timeoutCount ? [{ reason: "Provider timeout", count: timeoutCount }] : []),
    ...(unsupportedAirportCount
      ? [{ reason: "Unsupported airport", count: unsupportedAirportCount }]
      : []),
    ...(otherCount ? [{ reason: "Other provider error", count: otherCount }] : []),
  ];
}

export function allResultsOutput(output: SearchOutput) {
  const candidates = [...output.candidates]
    .sort(
      (left, right) =>
        effectiveFare(left) - effectiveFare(right) ||
        left.totalDurationMinutes - right.totalDurationMinutes ||
        left.totalStops - right.totalStops ||
        left.id.localeCompare(right.id),
    )
    .map((candidate) => summarizeItinerary(candidate))
    .filter((candidate): candidate is NonNullable<typeof candidate> => candidate != null);
  return {
    runId: output.runId,
    provider: output.provider,
    generatedAt: output.generatedAt,
    candidates,
    candidateCount: candidates.length,
    coverage: {
      theoreticalSearchTasks: output.coverage.theoreticalSearchTasks,
      plannedSearchTasks: output.coverage.plannedSearchTasks,
      completedSearchTasks: output.coverage.completedSearchTasks,
      failedSearchTasks: output.coverage.failedSearchTasks,
      verificationOperations: output.coverage.verificationOperations,
      budgetExhausted: output.coverage.budgetExhausted,
      searchedRoutes: output.coverage.searchedRoutes,
      searchedDatePairs: output.coverage.searchedDatePairs ?? [],
      searchedCabins: output.coverage.searchedCabins,
      warningCount: output.coverage.warnings.length,
      errorCount: output.coverage.errors.length,
      failureReasons: failureReasons(output.coverage.errors),
    },
    disclaimer: output.disclaimer,
    rawResultsUrl: `/api/results/${output.runId}/raw`,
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
export type AllResultsOutput = ReturnType<typeof allResultsOutput>;
