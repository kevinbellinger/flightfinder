import { randomUUID } from "node:crypto";
import type {
  Coverage,
  FlightProvider,
  FlightSearchRequest,
  Itinerary,
  SearchOutput,
  SearchTask,
} from "./domain.js";
import { buildSearchPlan } from "./planner.js";
import { applyCosts, deduplicate, recommendations } from "./ranking.js";
import type { SearchRequest } from "./schema.js";
import { ObservationStore } from "./storage.js";

async function parallelMapLimited<T, R>(
  items: T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  async function worker(): Promise<void> {
    while (cursor < items.length) {
      const index = cursor++;
      const item = items[index];
      if (item !== undefined) results[index] = await mapper(item);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, () => worker()),
  );
  return results;
}

function providerRequest(task: SearchTask, request: SearchRequest): FlightSearchRequest {
  return {
    ...task,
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
    maxResults: request.search_budget.results_per_search,
    airlineFilters: request.airlines,
    allianceFilters: request.alliances,
  };
}

function passesConstraints(itinerary: Itinerary, request: SearchRequest): boolean {
  if (!request.constraints.allow_self_transfer && itinerary.selfTransfer) return false;
  if (!request.constraints.allow_mixed_cabin && itinerary.mixedCabin) return false;
  if (
    request.constraints.max_total_duration_minutes != null &&
    itinerary.totalDurationMinutes > request.constraints.max_total_duration_minutes
  ) {
    return false;
  }
  return itinerary.directions.every(
    (direction) => direction.stops <= request.constraints.max_stops_per_direction,
  );
}

function verificationOrder(
  candidates: Itinerary[],
  request: SearchRequest,
): Itinerary[] {
  const byPrice = (left: Itinerary, right: Itinerary) =>
    (left.displayedPrice ?? left.reconnaissancePrice ?? Number.POSITIVE_INFINITY) -
    (right.displayedPrice ?? right.reconnaissancePrice ?? Number.POSITIVE_INFINITY);
  const queues = new Map(
    request.cabins.map((cabin) => [
      cabin,
      candidates.filter((candidate) => candidate.cabin === cabin).sort(byPrice),
    ]),
  );
  const ordered: Itinerary[] = [];
  while (ordered.length < candidates.length) {
    let added = false;
    for (const cabin of request.cabins) {
      const candidate = queues.get(cabin)?.shift();
      if (!candidate) continue;
      ordered.push(candidate);
      added = true;
    }
    if (!added) break;
  }
  return ordered;
}

export async function optimizeFlights(
  request: SearchRequest,
  provider: FlightProvider,
  store: ObservationStore,
): Promise<SearchOutput> {
  const runId = randomUUID();
  store.startRun(runId, provider.name, request);
  const plan = await buildSearchPlan(request, provider);
  const errors = [...plan.errors];
  const warnings: string[] = [];
  let completed = 0;
  let failed = 0;

  const batches = await parallelMapLimited(
    plan.tasks,
    request.search_budget.max_parallel_searches,
    async (task) => {
      try {
        const result = await provider.search(providerRequest(task, request));
        completed++;
        warnings.push(...result.warnings);
        return result.itineraries;
      } catch (error) {
        failed++;
        const message = error instanceof Error ? error.message : String(error);
        errors.push(
          `${task.origins.join(",")}-${task.destinations.join(",")}/${task.departure}/${task.cabin}: ${message}`,
        );
        return [];
      }
    },
  );

  const providerItineraries = batches.flat();
  let candidates = deduplicate(providerItineraries).filter((item) =>
    passesConstraints(item, request),
  );
  const toVerify = verificationOrder(candidates, request).slice(
    0,
    plan.verificationBudget,
  );
  const verified = await parallelMapLimited(
    toVerify,
    Math.min(2, request.search_budget.max_parallel_searches),
    async (item) => {
      try {
        return await provider.verify(item);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`${item.id}/verification: ${message}`);
        return {
          ...item,
          verificationError: `Booking resolution failed: ${message}`,
        };
      }
    },
  );
  const verifiedById = new Map(
    toVerify.map((item, index) => [item.id, verified[index] ?? item]),
  );
  candidates = candidates.map((item) => verifiedById.get(item.id) ?? item);
  try {
    await provider.discard?.(providerItineraries);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    warnings.push(`Provider context cleanup failed: ${message}`);
  }
  candidates = candidates.map((item) => applyCosts(item, request));

  const peerGroups = new Map<string, number[]>();
  for (const candidate of candidates) {
    const key = `${candidate.origin}:${candidate.destination}:${candidate.cabin}`;
    const price = candidate.resolvedPrice ?? candidate.displayedPrice;
    if (price != null) peerGroups.set(key, [...(peerGroups.get(key) ?? []), price]);
  }
  candidates = candidates.map((item) => {
    const peers = peerGroups.get(`${item.origin}:${item.destination}:${item.cabin}`) ?? [];
    return { ...item, valueSignal: store.classify(item, peers) };
  });
  for (const candidate of candidates) store.save(runId, candidate);

  candidates.sort(
    (left, right) =>
      (left.cost?.generalizedCost ?? Number.POSITIVE_INFINITY) -
      (right.cost?.generalizedCost ?? Number.POSITIVE_INFINITY),
  );
  const coverage: Coverage = {
    theoreticalSearchTasks: plan.theoreticalCount,
    plannedSearchTasks: plan.tasks.length,
    completedSearchTasks: completed,
    failedSearchTasks: failed,
    dateDiscoveryOperations: plan.discoveryOperations,
    verificationOperations: toVerify.length,
    budgetExhausted:
      plan.discoveryOperations + plan.tasks.length + toVerify.length >=
        request.search_budget.max_operations ||
      plan.tasks.length < plan.theoreticalCount,
    searchedRoutes: [
      ...new Set(
        plan.tasks.map(
          (task) => `${task.origins.join(",")}-${task.destinations.join(",")}`,
        ),
      ),
    ],
    searchedDatePairs: [
      ...new Map(
        plan.tasks.map((task) => [
          `${task.departure}:${task.return}`,
          { departure: task.departure, return: task.return },
        ]),
      ).values(),
    ],
    searchedCabins: [...new Set(plan.tasks.map((task) => task.cabin))],
    errors,
    warnings: [...new Set(warnings)],
  };
  return {
    runId,
    provider: provider.name,
    generatedAt: new Date().toISOString(),
    request,
    recommendations: recommendations(candidates),
    candidates,
    coverage,
    disclaimer:
      "Results are a bounded search, not a proof of the global cheapest fare. Displayed fares can change or disappear. 'Good value' and 'strong anomaly' are statistical signals, not proof of an airline pricing error. Baggage and seat fees are unknown unless explicitly resolved.",
  };
}
