import type { Cabin } from "./domain.js";
import { parseSearchRequest, type SearchRequest } from "./schema.js";

export const MAJOR_EUROPEAN_AIRPORTS = [
  "LHR",
  "CDG",
  "FRA",
  "AMS",
  "MAD",
  "BCN",
  "ZRH",
  "VIE",
  "CPH",
  "OSL",
];

export const MAJOR_AUSTRALIAN_AIRPORTS = ["SYD", "MEL", "BNE", "PER", "ADL"];
export const MAJOR_SOUTHEAST_ASIAN_AIRPORTS = [
  "SIN",
  "BKK",
  "KUL",
  "CGK",
  "MNL",
  "SGN",
  "HAN",
  "DPS",
  "KTI",
  "VTE",
];
export const MAJOR_ASIAN_CAPITAL_AIRPORTS = [
  "HND",
  "NRT",
  "ICN",
  "PEK",
  "TPE",
  "SIN",
  "BKK",
  "KUL",
  "CGK",
  "MNL",
  "HAN",
  "DEL",
  "KTM",
  "DAC",
  "CMB",
  "KTI",
  "VTE",
];
export const MAJOR_ASIAN_AIRPORTS = [
  "HND",
  "NRT",
  "ICN",
  "PEK",
  "PVG",
  "HKG",
  "TPE",
  "SIN",
  "BKK",
  "KUL",
  "CGK",
  "MNL",
  "SGN",
  "HAN",
  "DPS",
  "DEL",
  "BOM",
  "CMB",
  "KTM",
  "DAC",
];

const CITY_AIRPORTS: Record<string, string[]> = {
  london: ["LHR", "LGW"],
  paris: ["CDG", "ORY"],
  frankfurt: ["FRA"],
  amsterdam: ["AMS"],
  madrid: ["MAD"],
  barcelona: ["BCN"],
  zurich: ["ZRH"],
  vienna: ["VIE"],
  copenhagen: ["CPH"],
  oslo: ["OSL"],
  stockholm: ["ARN"],
  helsinki: ["HEL"],
  rome: ["FCO"],
  milan: ["MXP"],
  singapore: ["SIN"],
  bangkok: ["BKK"],
  "kuala lumpur": ["KUL"],
  jakarta: ["CGK"],
  manila: ["MNL"],
  hanoi: ["HAN"],
  "ho chi minh city": ["SGN"],
  saigon: ["SGN"],
  bali: ["DPS"],
  denpasar: ["DPS"],
  "phnom penh": ["KTI"],
  vientiane: ["VTE"],
  "bandar seri begawan": ["BWN"],
  "dili": ["DIL"],
  tokyo: ["HND", "NRT"],
  seoul: ["ICN"],
  beijing: ["PEK"],
  taipei: ["TPE"],
  "hong kong": ["HKG"],
  "new delhi": ["DEL"],
  delhi: ["DEL"],
  kathmandu: ["KTM"],
  dhaka: ["DAC"],
  colombo: ["CMB"],
  sydney: ["SYD"],
  melbourne: ["MEL"],
  brisbane: ["BNE"],
  perth: ["PER"],
  adelaide: ["ADL"],
};

const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
] as const;

export type QueryIntent = {
  origins?: string[];
  destinations?: string[];
  cabin?: Cabin;
  departureWindow?: { start: string; end: string };
  stayNights?: { min: number; max: number; step: number };
};

export type Ask = (question: string) => Promise<string>;
export type ClarificationField =
  | "origins"
  | "destinations"
  | "departureWindow"
  | "cabin"
  | "stayNights";

export type Clarification = {
  field: ClarificationField;
  question: string;
};

const CLARIFICATIONS: Record<ClarificationField, string> = {
  origins:
    "Departure cities, airports, or region (for example 'London', 'OSL, CPH', or 'major European airports'): ",
  destinations:
    "Destination cities, airports, or region (for example 'Bangkok, Singapore', 'major Asian airports', or 'major SE Asian destinations'): ",
  departureWindow:
    "Departure month or date range (for example 'March 2027' or '2027-03-01..2027-03-31'): ",
  cabin: "Cabin (economy, premium economy, business, or first): ",
  stayNights: "Trip length (for example '12-20 nights' or '14 nights'): ",
};

function isoDate(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parseDateWindow(text: string): QueryIntent["departureWindow"] {
  const range = text.match(
    /(\d{4}-\d{2}-\d{2})\s*(?:\.\.|to|through|-)\s*(\d{4}-\d{2}-\d{2})/i,
  );
  if (range?.[1] && range[2]) return { start: range[1], end: range[2] };

  const qualifiedMonth = text.match(
    new RegExp(
      `\\b(early|mid|middle\\s+of|late)[-\\s]+(${MONTHS.join("|")})\\s+(20\\d{2})\\b`,
      "i",
    ),
  );
  if (qualifiedMonth?.[1] && qualifiedMonth[2] && qualifiedMonth[3]) {
    const qualifier = qualifiedMonth[1].toLowerCase();
    const monthIndex = MONTHS.indexOf(
      qualifiedMonth[2].toLowerCase() as (typeof MONTHS)[number],
    );
    const year = Number.parseInt(qualifiedMonth[3], 10);
    const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
    const [startDay, endDay] =
      qualifier === "early"
        ? [1, 10]
        : qualifier === "late"
          ? [21, lastDay]
          : [11, 20];
    return {
      start: isoDate(year, monthIndex, startDay),
      end: isoDate(year, monthIndex, endDay),
    };
  }

  const monthMatch = text.match(
    new RegExp(`\\b(${MONTHS.join("|")})\\s+(20\\d{2})\\b`, "i"),
  );
  if (!monthMatch?.[1] || !monthMatch[2]) return undefined;
  const monthIndex = MONTHS.indexOf(monthMatch[1].toLowerCase() as (typeof MONTHS)[number]);
  const year = Number.parseInt(monthMatch[2], 10);
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  return {
    start: isoDate(year, monthIndex, 1),
    end: isoDate(year, monthIndex, lastDay),
  };
}

function parseStayNights(text: string): QueryIntent["stayNights"] {
  const range = text.match(/(?:for\s+)?(\d{1,3})\s*(?:-|to)\s*(\d{1,3})\s*nights?/i);
  if (range?.[1] && range[2]) {
    const min = Number.parseInt(range[1], 10);
    const max = Number.parseInt(range[2], 10);
    if (min > 0 && max >= min) return { min, max, step: 1 };
  }
  const fixed = text.match(/(?:for\s+)?(\d{1,3})\s*nights?/i);
  if (!fixed?.[1]) return undefined;
  const nights = Number.parseInt(fixed[1], 10);
  return nights > 0 ? { min: nights, max: nights, step: 1 } : undefined;
}

function parseAirportList(value: string): string[] | undefined {
  const normalized = value.trim().toLowerCase();
  if (/major\s+(?:european|europe)\s+(?:airports?|hubs?)/i.test(normalized)) {
    return MAJOR_EUROPEAN_AIRPORTS;
  }
  if (/major\s+australian\s+(?:airports?|hubs?)/i.test(normalized)) {
    return MAJOR_AUSTRALIAN_AIRPORTS;
  }
  if (
    /major\s+(?:(?:south\s*east|southeast|se)\s+asian)\s+(?:airports?|hubs?|destinations?|capitals?)/i.test(
      normalized,
    )
  ) {
    return MAJOR_SOUTHEAST_ASIAN_AIRPORTS;
  }
  if (/major\s+asian\s+(?:airports?|hubs?|destinations?)/i.test(normalized)) {
    return MAJOR_ASIAN_AIRPORTS;
  }
  if (/(?:major\s+)?asian\s+capitals?/i.test(normalized)) {
    return MAJOR_ASIAN_CAPITAL_AIRPORTS;
  }
  const codeTokens = value
    .toUpperCase()
    .split(/[\s,]+/)
    .filter(Boolean);
  if (
    codeTokens.length > 0 &&
    codeTokens.every((code) => /^[A-Z0-9]{3}$/.test(code))
  ) {
    return [...new Set(codeTokens)];
  }
  const locations = value
    .split(/\s*(?:,|;|\bor\b|\band\b)\s*/i)
    .map((location) =>
      location
        .trim()
        .toLowerCase()
        .replace(/^(?:a|an|the)\s+/, "")
        .replace(/\s+(?:airports?|hubs?)$/, ""),
    )
    .filter(Boolean);
  const airports = locations.flatMap((location) => CITY_AIRPORTS[location] ?? []);
  return locations.length > 0 &&
    airports.length > 0 &&
    locations.every((location) => CITY_AIRPORTS[location] !== undefined)
    ? [...new Set(airports)]
    : undefined;
}

function explicitLocations(text: string, preposition: "from" | "to"): string[] | undefined {
  const boundary =
    preposition === "from"
      ? "(?=\\s+to\\b|\\s+in\\b|\\s+during\\b|\\s+for\\b|$)"
      : "(?=\\s+in\\b|\\s+during\\b|\\s+for\\b|\\s+departing\\b|\\s+from\\b|$)";
  const match = text.match(new RegExp(`\\b${preposition}\\s+(.+?)${boundary}`, "i"));
  return match?.[1] ? parseAirportList(match[1]) : undefined;
}

export function parseFreeTextQuery(text: string): QueryIntent {
  const lower = text.toLowerCase();
  const cabin: Cabin | undefined = lower.includes("premium economy")
    ? "PREMIUM_ECONOMY"
    : lower.includes("first class") || /\bfirst\b/.test(lower)
      ? "FIRST"
      : lower.includes("business class") || /\bbusiness\b/.test(lower)
        ? "BUSINESS"
        : lower.includes("economy")
          ? "ECONOMY"
          : undefined;

  const origins = /(?:major\s+european|european\s+major)\s+(?:airports?|hubs?)/i.test(text)
    ? MAJOR_EUROPEAN_AIRPORTS
    : explicitLocations(text, "from");
  const destinations =
    /major\s+australian\s+(?:airports?|hubs?)/i.test(text)
      ? MAJOR_AUSTRALIAN_AIRPORTS
      : /major\s+(?:(?:south\s*east|southeast|se)\s+asian)\s+(?:airports?|hubs?|destinations?|capitals?)/i.test(
            text,
          )
        ? MAJOR_SOUTHEAST_ASIAN_AIRPORTS
        : /major\s+asian\s+(?:airports?|hubs?|destinations?)/i.test(text)
          ? MAJOR_ASIAN_AIRPORTS
          : /(?:major\s+)?asian\s+capitals?/i.test(text)
            ? MAJOR_ASIAN_CAPITAL_AIRPORTS
            : explicitLocations(text, "to");
  const departureWindow = parseDateWindow(text);
  const stayNights = parseStayNights(text);

  return {
    ...(origins ? { origins } : {}),
    ...(destinations ? { destinations } : {}),
    ...(cabin ? { cabin } : {}),
    ...(departureWindow ? { departureWindow } : {}),
    ...(stayNights ? { stayNights } : {}),
  };
}

export function nextClarification(intent: QueryIntent): Clarification | null {
  for (const field of [
    "origins",
    "destinations",
    "departureWindow",
    "cabin",
    "stayNights",
  ] as const) {
    if (intent[field] === undefined) {
      return { field, question: CLARIFICATIONS[field].trim() };
    }
  }
  return null;
}

export function applyClarification(
  intent: QueryIntent,
  field: ClarificationField,
  answer: string,
): QueryIntent {
  const value =
    field === "origins" || field === "destinations"
      ? parseAirportList(answer)
      : field === "departureWindow"
        ? parseDateWindow(answer)
        : field === "cabin"
          ? parseFreeTextQuery(answer).cabin
          : parseStayNights(answer);
  if (value === undefined) {
    throw new Error(`Could not understand ${field}: ${answer}`);
  }
  return { ...intent, [field]: value };
}

export function queryIntentToRequest(intent: QueryIntent): SearchRequest {
  const missing = nextClarification(intent);
  if (missing) throw new Error(`Missing required query field: ${missing.field}`);
  const { origins, destinations, departureWindow, cabin, stayNights } = intent;
  if (!origins || !destinations || !departureWindow || !cabin || !stayNights) {
    throw new Error("Query intent is incomplete");
  }
  return parseSearchRequest({
    origins,
    destinations,
    trip: {
      type: "round_trip",
      dates: {
        mode: "flexible",
        departure_window: departureWindow,
        stay_nights: stayNights,
      },
    },
    cabins: [cabin],
    airlines: { include: [], exclude: [] },
    alliances: { include: [], exclude: [] },
    passengers: { adults: 1, children: 0, infants_in_seat: 0, infants_on_lap: 0 },
    constraints: {
      max_stops_per_direction: 2,
      max_total_duration_minutes: null,
      allow_self_transfer: false,
      allow_mixed_cabin: true,
    },
    cost_model: {
      currency: "NOK",
      point_of_sale: "NO",
      language: "en-GB",
      value_of_time_per_hour: 150,
      stop_penalty: 300,
      self_transfer_penalty: 1500,
      airport_costs: {},
    },
    search_budget: {
      max_operations: 30,
      max_parallel_searches: 2,
      max_date_candidates: 4,
      results_per_search: 2,
      verify_top: 3,
    },
  });
}

export async function clarifyQuery(text: string, ask: Ask): Promise<SearchRequest> {
  let intent = parseFreeTextQuery(text);
  while (true) {
    const clarification = nextClarification(intent);
    if (!clarification) return queryIntentToRequest(intent);
    const answer = (await ask(`${clarification.question} `)).trim();
    try {
      intent = applyClarification(intent, clarification.field, answer);
    } catch {
      // Ask the same focused question again when the answer is not parseable.
    }
  }
}
