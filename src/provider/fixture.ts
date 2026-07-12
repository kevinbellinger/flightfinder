import { createHash, randomUUID } from "node:crypto";
import type {
  Cabin,
  DateDiscoveryRequest,
  Direction,
  DiscoveredDate,
  FlightProvider,
  FlightSearchRequest,
  Itinerary,
  ProviderSearchResult,
} from "../domain.js";

const CABIN_MULTIPLIER: Record<Cabin, number> = {
  ECONOMY: 1,
  PREMIUM_ECONOMY: 1.65,
  BUSINESS: 3.1,
  FIRST: 5.2,
};

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function daysBetween(start: string, end: string): number {
  return Math.round(
    (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000,
  );
}

function stableNumber(seed: string): number {
  return Number.parseInt(createHash("sha256").update(seed).digest("hex").slice(0, 8), 16);
}

function priceFor(
  origin: string,
  destination: string,
  departure: string,
  cabin: Cabin,
): number {
  const noise = stableNumber(`${origin}:${destination}:${departure}:${cabin}`) % 230;
  const day = Number.parseInt(departure.slice(-2), 10);
  const dealFactor = day % 11 === 0 ? 0.68 : 1;
  return Math.round((420 + noise) * CABIN_MULTIPLIER[cabin] * dealFactor);
}

function direction(
  origin: string,
  destination: string,
  date: string,
  suffix: string,
  stops: number,
): Direction {
  const departure = new Date(`${date}T09:00:00Z`);
  const duration = 480 + stops * 110;
  const arrival = new Date(departure.getTime() + duration * 60_000);
  return {
    segments: [
      {
        airline: "FF",
        airlineName: "Fixture Air",
        operatingAirline: "FF",
        operatingAirlineName: "Fixture Air",
        flightNumber: `${suffix}${100 + (stableNumber(origin + destination + date) % 800)}`,
        operatingFlightNumber: null,
        origin,
        originName: null,
        destination,
        destinationName: null,
        departureTime: departure.toISOString(),
        arrivalTime: arrival.toISOString(),
        durationMinutes: duration,
        aircraft: "Boeing 787-9",
        legroom: null,
        overnight: false,
      },
    ],
    durationMinutes: duration,
    stops,
    selfTransfer: false,
    mixedCabin: false,
    overnightLayover: false,
  };
}

export class FixtureFlightProvider implements FlightProvider {
  readonly name = "fixture";

  async discoverDates(request: DateDiscoveryRequest): Promise<DiscoveredDate[]> {
    const count = daysBetween(request.startDate, request.endDate);
    const results: DiscoveredDate[] = [];
    for (let offset = 0; offset <= count; offset++) {
      const departure = addDays(request.startDate, offset);
      const returnDate = addDays(departure, request.stayNights);
      let best = Number.POSITIVE_INFINITY;
      for (const origin of request.origins) {
        for (const destination of request.destinations) {
          best = Math.min(best, priceFor(origin, destination, departure, request.cabin));
        }
      }
      results.push({
        departure,
        return: returnDate,
        price: best,
        currency: request.currency,
      });
    }
    return results;
  }

  async search(request: FlightSearchRequest): Promise<ProviderSearchResult> {
    const count = Math.min(request.maxResults, 3);
    const itineraries: Itinerary[] = [];
    const route = request.origins
      .flatMap((origin) =>
        request.destinations.map((destination) => ({
          origin,
          destination,
          price: priceFor(origin, destination, request.departure, request.cabin),
        })),
      )
      .sort((left, right) => left.price - right.price)[0];
    if (!route) return { itineraries: [], warnings: [] };
    for (let index = 0; index < count; index++) {
      const stops = Math.min(index, request.maxStops);
      const price = route.price + index * 65;
      const directions = [
        direction(route.origin, route.destination, request.departure, "FF", stops),
        direction(route.destination, route.origin, request.return, "FG", stops),
      ];
      const id = createHash("sha256")
        .update(
          `${route.origin}:${route.destination}:${request.departure}:${request.return}:${request.cabin}:${index}`,
        )
        .digest("hex");
      itineraries.push({
        ...request,
        origin: route.origin,
        destination: route.destination,
        id,
        provider: this.name,
        observedAt: new Date().toISOString(),
        directions,
        offers: [
          {
            seller: "Fixture Air",
            price,
            currency: request.currency,
            fareName: "Fixture fare",
            bookingUrl: `https://example.test/book/${id}`,
            airlineDirect: true,
            status: "displayed",
          },
        ],
        displayedPrice: price,
        resolvedPrice: null,
        currency: request.currency,
        bookingUrl: `https://example.test/book/${id}`,
        verificationError: null,
        totalDurationMinutes: directions.reduce((sum, item) => sum + item.durationMinutes, 0),
        totalStops: directions.reduce((sum, item) => sum + item.stops, 0),
        selfTransfer: false,
        mixedCabin: false,
        cost: null,
        valueSignal: null,
        providerReference: randomUUID(),
      });
    }
    return { itineraries, warnings: [] };
  }

  async verify(itinerary: Itinerary): Promise<Itinerary> {
    const displayed = itinerary.displayedPrice;
    if (displayed == null) {
      return { ...itinerary, verificationError: "fixture itinerary has no displayed price" };
    }
    const resolvedPrice = displayed + (stableNumber(itinerary.id) % 2 === 0 ? 0 : 7);
    const resolvedOffer = {
      seller: "Fixture Air",
      price: resolvedPrice,
      currency: itinerary.currency,
      fareName: "Fixture verified fare",
      bookingUrl: itinerary.bookingUrl,
      airlineDirect: true,
      status: "resolved" as const,
    };
    return {
      ...itinerary,
      resolvedPrice,
      offers: [resolvedOffer, ...itinerary.offers],
      verificationError: null,
    };
  }
}
