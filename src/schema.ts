import { z } from "zod";
import { CABINS } from "./domain.js";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD")
  .refine(
    (value) => {
      const parsed = new Date(`${value}T00:00:00Z`);
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    },
    { message: "expected a valid calendar date" },
  );
const iata = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3}$/, "expected an IATA code");
const airline = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{2}$/, "expected a two-character airline IATA code");
const alliance = z.enum(["ONEWORLD", "SKYTEAM", "STAR_ALLIANCE"]);
const unique = <T>(values: T[]): T[] => [...new Set(values)];
const airportCosts = z
  .record(z.string(), z.number().nonnegative())
  .refine(
    (costs) => Object.keys(costs).every((code) => /^[A-Z0-9]{3}$/i.test(code.trim())),
    { message: "airport cost keys must be three-character IATA codes" },
  )
  .transform((costs) =>
    Object.fromEntries(
      Object.entries(costs).map(([code, cost]) => [code.trim().toUpperCase(), cost]),
    ),
  );

const exactTripSchema = z.object({
  type: z.literal("round_trip"),
  dates: z.object({
    mode: z.literal("exact"),
    pairs: z
      .array(z.object({ departure: isoDate, return: isoDate }))
      .min(1)
      .max(100)
      .transform((pairs) =>
        pairs.filter(
          (pair, index) =>
            pairs.findIndex(
              (candidate) =>
                candidate.departure === pair.departure && candidate.return === pair.return,
            ) === index,
        ),
      ),
  }),
});

const flexibleTripSchema = z.object({
  type: z.literal("round_trip"),
  dates: z.object({
    mode: z.literal("flexible"),
    departure_window: z.object({ start: isoDate, end: isoDate }),
    stay_nights: z.object({
      min: z.number().int().positive().max(365),
      max: z.number().int().positive().max(365),
      step: z.number().int().positive().max(30).default(1),
    }),
  }),
});

export const searchRequestSchema = z
  .object({
    origins: z.array(iata).min(1).max(20).transform(unique),
    destinations: z.array(iata).min(1).max(20).transform(unique),
    trip: z.union([exactTripSchema, flexibleTripSchema]),
    cabins: z.array(z.enum(CABINS)).min(1).max(4).transform(unique),
    airlines: z
      .object({
        include: z.array(airline).max(50).transform(unique).default([]),
        exclude: z.array(airline).max(50).transform(unique).default([]),
      })
      .default({ include: [], exclude: [] }),
    alliances: z
      .object({
        include: z.array(alliance).max(3).transform(unique).default([]),
        exclude: z.array(alliance).max(3).transform(unique).default([]),
      })
      .default({ include: [], exclude: [] }),
    passengers: z
      .object({
        adults: z.number().int().min(1).max(9).default(1),
        children: z.number().int().min(0).max(8).default(0),
        infants_in_seat: z.number().int().min(0).max(8).default(0),
        infants_on_lap: z.number().int().min(0).max(8).default(0),
      })
      .default({ adults: 1, children: 0, infants_in_seat: 0, infants_on_lap: 0 }),
    constraints: z
      .object({
        max_stops_per_direction: z.number().int().min(0).max(3).default(1),
        max_total_duration_minutes: z.number().int().positive().nullable().default(null),
        allow_self_transfer: z.boolean().default(false),
        allow_mixed_cabin: z.boolean().default(true),
      })
      .default({
        max_stops_per_direction: 1,
        max_total_duration_minutes: null,
        allow_self_transfer: false,
        allow_mixed_cabin: true,
      }),
    cost_model: z
      .object({
        currency: z.string().toUpperCase().regex(/^[A-Z]{3}$/).default("USD"),
        point_of_sale: z.string().toUpperCase().regex(/^[A-Z]{2}$/).default("US"),
        language: z.string().default("en-US"),
        value_of_time_per_hour: z.number().nonnegative().default(0),
        stop_penalty: z.number().nonnegative().default(0),
        self_transfer_penalty: z.number().nonnegative().default(0),
        airport_costs: airportCosts.default({}),
      })
      .default({
        currency: "USD",
        point_of_sale: "US",
        language: "en-US",
        value_of_time_per_hour: 0,
        stop_penalty: 0,
        self_transfer_penalty: 0,
        airport_costs: {},
      }),
    search_budget: z
      .object({
        max_operations: z.number().int().min(1).max(1000).default(60),
        max_parallel_searches: z.number().int().min(1).max(10).default(2),
        max_date_candidates: z.number().int().min(1).max(100).default(12),
        results_per_search: z.number().int().min(1).max(10).default(3),
        verify_top: z.number().int().min(0).max(20).default(5),
      })
      .default({
        max_operations: 60,
        max_parallel_searches: 2,
        max_date_candidates: 12,
        results_per_search: 3,
        verify_top: 5,
      }),
  })
  .superRefine((request, context) => {
    const today = new Date().toISOString().slice(0, 10);
    const originSet = new Set(request.origins);
    if (request.destinations.some((airport) => originSet.has(airport))) {
      context.addIssue({
        code: "custom",
        path: ["destinations"],
        message: "origin and destination airport lists must not overlap",
      });
    }
    const includedAirlines = new Set(request.airlines.include);
    if (request.airlines.exclude.some((code) => includedAirlines.has(code))) {
      context.addIssue({
        code: "custom",
        path: ["airlines"],
        message: "the same airline cannot be both included and excluded",
      });
    }
    const includedAlliances = new Set(request.alliances.include);
    if (request.alliances.exclude.some((name) => includedAlliances.has(name))) {
      context.addIssue({
        code: "custom",
        path: ["alliances"],
        message: "the same alliance cannot be both included and excluded",
      });
    }
    const passengerCount =
      request.passengers.adults +
      request.passengers.children +
      request.passengers.infants_in_seat +
      request.passengers.infants_on_lap;
    if (passengerCount > 9) {
      context.addIssue({
        code: "custom",
        path: ["passengers"],
        message: "the total passenger count cannot exceed 9",
      });
    }
    if (request.passengers.infants_on_lap > request.passengers.adults) {
      context.addIssue({
        code: "custom",
        path: ["passengers", "infants_on_lap"],
        message: "infants on lap cannot exceed the number of adults",
      });
    }

    const pairs =
      request.trip.dates.mode === "exact" ? request.trip.dates.pairs : [];
    for (const [index, pair] of pairs.entries()) {
      if (pair.departure < today) {
        context.addIssue({
          code: "custom",
          path: ["trip", "dates", "pairs", index, "departure"],
          message: "departure date cannot be in the past",
        });
      }
      if (pair.return <= pair.departure) {
        context.addIssue({
          code: "custom",
          path: ["trip", "dates", "pairs", index, "return"],
          message: "return date must be after departure",
        });
      }
    }

    if (request.trip.dates.mode === "flexible") {
      const { departure_window: window, stay_nights: stay } = request.trip.dates;
      if (window.start < today || window.end < window.start) {
        context.addIssue({
          code: "custom",
          path: ["trip", "dates", "departure_window"],
          message: "departure window must be future-facing and ordered",
        });
      }
      if (stay.max < stay.min) {
        context.addIssue({
          code: "custom",
          path: ["trip", "dates", "stay_nights"],
          message: "stay_nights.max must be at least stay_nights.min",
        });
      }
    }
  });

export type SearchRequest = z.infer<typeof searchRequestSchema>;

export function parseSearchRequest(input: unknown): SearchRequest {
  return searchRequestSchema.parse(input);
}
