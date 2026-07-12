import type {
  DateDiscoveryRequest,
  DatePair,
  FlightProvider,
  SearchTask,
} from "./domain.js";
import type { SearchRequest } from "./schema.js";

function stayLengths(request: SearchRequest): number[] {
  if (request.trip.dates.mode === "exact") return [];
  const { min, max, step } = request.trip.dates.stay_nights;
  const values: number[] = [];
  for (let value = min; value <= max; value += step) values.push(value);
  if (values.at(-1) !== max) values.push(max);
  return values;
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function dedupeDatePairs(pairs: Array<DatePair & { price: number | null }>) {
  const seen = new Map<string, DatePair & { price: number | null }>();
  for (const pair of pairs) {
    const key = `${pair.departure}:${pair.return}`;
    const prior = seen.get(key);
    if (!prior || (pair.price ?? Number.POSITIVE_INFINITY) < (prior.price ?? Number.POSITIVE_INFINITY)) {
      seen.set(key, pair);
    }
  }
  return [...seen.values()];
}

function selectDiverseDatePairs(
  pairs: Array<DatePair & { price: number | null }>,
  limit: number,
) {
  const sorted = dedupeDatePairs(pairs).sort(
    (left, right) =>
      (left.price ?? Number.POSITIVE_INFINITY) -
      (right.price ?? Number.POSITIVE_INFINITY),
  );
  const selected: typeof sorted = [];
  const selectedKeys = new Set<string>();
  const departures = new Set<string>();
  for (const pair of sorted) {
    if (departures.has(pair.departure)) continue;
    selected.push(pair);
    departures.add(pair.departure);
    selectedKeys.add(`${pair.departure}:${pair.return}`);
    if (selected.length >= limit) return selected;
  }
  for (const pair of sorted) {
    const key = `${pair.departure}:${pair.return}`;
    if (selectedKeys.has(key)) continue;
    selected.push(pair);
    if (selected.length >= limit) break;
  }
  return selected;
}

function balancedRoutes(origins: string[], destinations: string[]) {
  return origins.flatMap((_, round) =>
    destinations.map((destination, destinationIndex) => ({
      origin: origins[(destinationIndex + round) % origins.length]!,
      destination,
    })),
  );
}

function chunks<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

export type SearchPlan = {
  tasks: SearchTask[];
  theoreticalCount: number;
  discoveryOperations: number;
  verificationBudget: number;
  errors: string[];
};

export async function buildSearchPlan(
  request: SearchRequest,
  provider: FlightProvider,
): Promise<SearchPlan> {
  const routeCount = request.origins.length * request.destinations.length;
  const errors: string[] = [];
  let discoveryOperations = 0;
  const pairsByCabin = new Map<
    SearchRequest["cabins"][number],
    Array<DatePair & { price: number | null }>
  >();

  if (request.trip.dates.mode === "exact") {
    for (const cabin of request.cabins) {
      pairsByCabin.set(
        cabin,
        request.trip.dates.pairs.map((pair) => ({ ...pair, price: null })),
      );
    }
  } else {
    const durations = stayLengths(request);
    const routePairs = balancedRoutes(request.origins, request.destinations);
    const discoveryBudget =
      request.search_budget.max_operations < 2
        ? 0
        : Math.max(
            1,
            Math.min(
              durations.length * request.cabins.length,
              Math.floor(request.search_budget.max_operations / 3),
            ),
          );
    for (const cabin of request.cabins) pairsByCabin.set(cabin, []);
    outer: for (const stayNights of durations) {
      for (const cabin of request.cabins) {
        if (discoveryOperations >= discoveryBudget) break outer;
        const probeRoute = routePairs[discoveryOperations % routePairs.length];
        if (!probeRoute) break outer;
        const discovery: DateDiscoveryRequest = {
          origins: [probeRoute.origin],
          destinations: [probeRoute.destination],
          startDate: request.trip.dates.departure_window.start,
          endDate: request.trip.dates.departure_window.end,
          stayNights,
          cabin,
          currency: request.cost_model.currency,
          country: request.cost_model.point_of_sale,
          language: request.cost_model.language,
          passengers: {
            adults: request.passengers.adults,
            children: request.passengers.children,
            infantsInSeat: request.passengers.infants_in_seat,
            infantsOnLap: request.passengers.infants_on_lap,
          },
          maxStops: request.constraints.max_stops_per_direction,
          airlineFilters: request.airlines,
          allianceFilters: request.alliances,
        };
        discoveryOperations++;
        try {
          const results = await provider.discoverDates(discovery);
          pairsByCabin.get(cabin)?.push(
            ...results.map((result) => ({
              departure: result.departure,
              return: result.return,
              price: result.price,
            })),
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          errors.push(
            `${cabin}/${stayNights} nights/${probeRoute.origin}-${probeRoute.destination}: ${message}`,
          );
        }
      }
    }
    for (const cabin of request.cabins) {
      const candidates = pairsByCabin.get(cabin) ?? [];
      let distinct = selectDiverseDatePairs(
        candidates,
        request.search_budget.max_date_candidates,
      );
      if (distinct.length === 0) {
        const window = request.trip.dates.departure_window;
        const fallbackDates = [...new Set([window.start, window.end])];
        distinct = durations
          .flatMap((stayNights) =>
            fallbackDates.map((departure) => ({
              departure,
              return: addDays(departure, stayNights),
              price: null,
            })),
          )
          .slice(0, request.search_budget.max_date_candidates);
        errors.push(
          `${cabin}: calendar discovery returned no prices; using deterministic fallback dates.`,
        );
      }
      pairsByCabin.set(cabin, distinct);
    }
  }

  const availableOperations = Math.max(
    0,
    request.search_budget.max_operations - discoveryOperations,
  );
  const reservedVerificationOperations = Math.min(
    request.search_budget.verify_top,
    Math.floor(availableOperations / 2),
  );
  const remainingBudget = availableOperations - reservedVerificationOperations;
  const routes = balancedRoutes(request.origins, request.destinations);
  const datePairCount = [...pairsByCabin.values()].reduce(
    (sum, pairs) => sum + pairs.length,
    0,
  );
  const useGroupedRoutes = routes.length * datePairCount > remainingBudget;
  const taskStrata = new Map<
    SearchRequest["cabins"][number],
    Array<{ reconnaissancePrice: number | null; tasks: SearchTask[] }>
  >(request.cabins.map((cabin) => [cabin, []]));
  for (const cabin of request.cabins) {
    const pairs = pairsByCabin.get(cabin) ?? [];
    for (const pair of pairs) {
      const taskRoutes = useGroupedRoutes
        ? chunks(request.origins, 2).flatMap((origins) =>
            request.destinations.map((destination) => ({
              origins,
              destinations: [destination],
            })),
          )
        : routes.map((route) => ({
            origins: [route.origin],
            destinations: [route.destination],
          }));
      taskStrata.get(cabin)?.push({
        reconnaissancePrice: pair.price,
        tasks: taskRoutes.map((route) => ({
          origins: route.origins,
          destinations: route.destinations,
          departure: pair.departure,
          return: pair.return,
          cabin,
          reconnaissancePrice: pair.price,
        })),
      });
    }
    taskStrata
      .get(cabin)
      ?.sort(
        (left, right) =>
          (left.reconnaissancePrice ?? Number.POSITIVE_INFINITY) -
          (right.reconnaissancePrice ?? Number.POSITIVE_INFINITY),
      );
  }

  const stratumCursor = new Map(
    request.cabins.map((cabin) => [cabin, 0]),
  );
  const selectedTasks: SearchTask[] = [];
  while (selectedTasks.length < remainingBudget) {
    let added = false;
    for (const cabin of request.cabins) {
      const strata = taskStrata.get(cabin) ?? [];
      let task: SearchTask | undefined;
      for (let attempt = 0; attempt < strata.length; attempt++) {
        const cursor = stratumCursor.get(cabin) ?? 0;
        const stratum = strata[cursor % strata.length];
        stratumCursor.set(cabin, cursor + 1);
        task = stratum?.tasks.shift();
        if (task) break;
      }
      if (!task) continue;
      selectedTasks.push(task);
      added = true;
      if (selectedTasks.length >= remainingBudget) break;
    }
    if (!added) break;
  }
  return {
    tasks: selectedTasks,
    theoreticalCount:
      request.trip.dates.mode === "exact"
        ? routeCount * request.cabins.length * request.trip.dates.pairs.length
        : routeCount *
          request.cabins.length *
          stayLengths(request).length *
          Math.max(
            1,
            Math.round(
              (Date.parse(request.trip.dates.departure_window.end) -
                Date.parse(request.trip.dates.departure_window.start)) /
                86_400_000,
            ) + 1,
          ),
    discoveryOperations,
    verificationBudget: Math.min(
      request.search_budget.verify_top,
      Math.max(0, availableOperations - selectedTasks.length),
    ),
    errors,
  };
}
