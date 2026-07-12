import type { AllianceName, Cabin } from "./domain.js";
import { parseSearchRequest, type SearchRequest } from "./schema.js";
import {
  MAJOR_ASIAN_AIRPORTS,
  MAJOR_ASIAN_CAPITAL_AIRPORTS,
  MAJOR_AUSTRALIAN_AIRPORTS,
  MAJOR_EUROPEAN_AIRPORTS,
  MAJOR_SOUTHEAST_ASIAN_AIRPORTS,
  parseBareCityRoute,
  parseLocationList,
} from "./location-catalog.js";

export {
  MAJOR_ASIAN_AIRPORTS,
  MAJOR_ASIAN_CAPITAL_AIRPORTS,
  MAJOR_AUSTRALIAN_AIRPORTS,
  MAJOR_EUROPEAN_AIRPORTS,
  MAJOR_SOUTHEAST_ASIAN_AIRPORTS,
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
  passengers?: { adults: number; children: number };
  maxStops?: number;
  airlines?: { include: string[]; exclude: string[] };
  alliances?: { include: AllianceName[]; exclude: AllianceName[] };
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

function naturalDateWindow(
  monthName: string,
  yearText: string,
  startDay: number,
  endDay: number,
): QueryIntent["departureWindow"] {
  const monthIndex = MONTHS.indexOf(monthName.toLowerCase() as (typeof MONTHS)[number]);
  const year = Number.parseInt(yearText, 10);
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  if (monthIndex < 0 || startDay < 1 || endDay < startDay || endDay > lastDay) return undefined;
  return {
    start: isoDate(year, monthIndex, startDay),
    end: isoDate(year, monthIndex, endDay),
  };
}

function parseDateWindow(text: string): QueryIntent["departureWindow"] {
  const range = text.match(
    /(\d{4}-\d{2}-\d{2})\s*(?:\.\.|to|through|-)\s*(\d{4}-\d{2}-\d{2})/i,
  );
  if (range?.[1] && range[2]) return { start: range[1], end: range[2] };

  const dayFirstRange = text.match(
    new RegExp(
      `(?:between\\s+)?(\\d{1,2})\\s*(?:-|to|through|and)\\s*(\\d{1,2})\\s+(${MONTHS.join("|")})\\s+(20\\d{2})`,
      "i",
    ),
  );
  if (dayFirstRange?.[1] && dayFirstRange[2] && dayFirstRange[3] && dayFirstRange[4]) {
    return naturalDateWindow(
      dayFirstRange[3],
      dayFirstRange[4],
      Number.parseInt(dayFirstRange[1], 10),
      Number.parseInt(dayFirstRange[2], 10),
    );
  }
  const monthFirstRange = text.match(
    new RegExp(
      `\\b(${MONTHS.join("|")})\\s+(\\d{1,2})\\s*(?:-|to|through)\\s*(\\d{1,2}),?\\s+(20\\d{2})`,
      "i",
    ),
  );
  if (
    monthFirstRange?.[1] &&
    monthFirstRange[2] &&
    monthFirstRange[3] &&
    monthFirstRange[4]
  ) {
    return naturalDateWindow(
      monthFirstRange[1],
      monthFirstRange[4],
      Number.parseInt(monthFirstRange[2], 10),
      Number.parseInt(monthFirstRange[3], 10),
    );
  }

  const exactDate = text.match(
    new RegExp(
      `\\b(around\\s+)?(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTHS.join("|")})|(${MONTHS.join("|")})\\s+(\\d{1,2})(?:st|nd|rd|th)?)\\s*,?\\s*(20\\d{2})\\b`,
      "i",
    ),
  );
  if (exactDate?.[6]) {
    const month = exactDate[3] ?? exactDate[4];
    const day = Number.parseInt(exactDate[2] ?? exactDate[5] ?? "", 10);
    if (month && Number.isFinite(day)) {
      const monthIndex = MONTHS.indexOf(month.toLowerCase() as (typeof MONTHS)[number]);
      const year = Number.parseInt(exactDate[6], 10);
      const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
      const radius = exactDate[1] ? 3 : 0;
      return naturalDateWindow(
        month,
        exactDate[6],
        Math.max(1, day - radius),
        Math.min(lastDay, day + radius),
      );
    }
  }

  const qualifiedMonth = text.match(
    new RegExp(
      `\\b(early|mid|middle|late|start|beginning|end|first\\s+week|last\\s+week|first\\s+half|second\\s+half)(?:\\s+of)?[-\\s]+(${MONTHS.join("|")})\\s+(20\\d{2})\\b`,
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
    const [startDay, endDay] = qualifier === "first week"
      ? [1, 7]
      : qualifier === "first half"
        ? [1, 15]
        : qualifier === "second half"
          ? [16, lastDay]
          : qualifier === "last week"
            ? [Math.max(1, lastDay - 6), lastDay]
            : ["early", "start", "beginning"].includes(qualifier)
              ? [1, 10]
              : ["late", "end"].includes(qualifier)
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
  const weekRange = text.match(/(?:for\s+)?(\d{1,2})\s*(?:-|to)\s*(\d{1,2})\s*weeks?/i);
  if (weekRange?.[1] && weekRange[2]) {
    const min = Number.parseInt(weekRange[1], 10) * 7;
    const max = Number.parseInt(weekRange[2], 10) * 7;
    if (min > 0 && max >= min) return { min, max, step: 1 };
  }
  const approximateWeeks = text.match(/(?:about|around|roughly)\s+(\d{1,2})\s*weeks?/i);
  if (approximateWeeks?.[1]) {
    const nights = Number.parseInt(approximateWeeks[1], 10) * 7;
    return { min: Math.max(1, nights - 2), max: nights + 2, step: 1 };
  }
  const fixedWeeks = text.match(/(?:for\s+)?(\d{1,2})\s*weeks?/i);
  if (fixedWeeks?.[1]) {
    const nights = Number.parseInt(fixedWeeks[1], 10) * 7;
    return nights > 0 ? { min: nights, max: nights, step: 1 } : undefined;
  }
  const wordWeek = text.match(/\b(one|two|three|four|five|six)\s+weeks?\b/i);
  if (wordWeek?.[1]) {
    const count = ["one", "two", "three", "four", "five", "six"].indexOf(
      wordWeek[1].toLowerCase(),
    ) + 1;
    return { min: count * 7, max: count * 7, step: 1 };
  }
  if (/\b(?:a\s+)?fortnight\b/i.test(text)) return { min: 14, max: 14, step: 1 };
  if (/\blong weekend\b/i.test(text)) return { min: 3, max: 4, step: 1 };
  const fixed = text.match(/(?:for\s+)?(\d{1,3})\s*nights?/i);
  if (!fixed?.[1]) return undefined;
  const nights = Number.parseInt(fixed[1], 10);
  return nights > 0 ? { min: nights, max: nights, step: 1 } : undefined;
}

function explicitLocations(text: string, role: "origin" | "destination"): string[] | undefined {
  const marker =
    role === "origin"
      ? "(?:departing\\s+from|leaving\\s+from|flying\\s+from|out\\s+of|from)"
      : "(?:flying\\s+to|travelling\\s+to|traveling\\s+to|heading\\s+to|into|to)";
  const dateWords = [
    "in",
    "during",
    "on",
    "between",
    "around",
    "early",
    "mid",
    "middle",
    "late",
    "start",
    "beginning",
    "end",
    ...MONTHS,
  ].join("|");
  const boundary =
    role === "origin"
      ? `(?=\\s+(?:to|into|for|${dateWords})\\b|$)`
      : `(?=\\s+(?:for|departing|leaving|from|${dateWords})\\b|$)`;
  const match = text.match(new RegExp(`\\b${marker}\\s+(.+?)${boundary}`, "i"));
  return match?.[1] ? parseLocationList(match[1]) : undefined;
}

function parsePassengers(text: string): QueryIntent["passengers"] {
  const adults = text.match(/\b(\d+)\s+adults?\b/i);
  const children = text.match(/\b(\d+)\s+(?:child(?:ren)?|kids?)\b/i);
  const travelers = text.match(/\b(\d+)\s+(?:people|persons?|travell?ers?|passengers?)\b/i);
  if (!adults?.[1] && !children?.[1] && !travelers?.[1]) return undefined;
  return {
    adults: Number.parseInt(adults?.[1] ?? travelers?.[1] ?? "1", 10),
    children: Number.parseInt(children?.[1] ?? "0", 10),
  };
}

function parseMaxStops(text: string): number | undefined {
  if (/\b(?:non[- ]?stop|direct flights? only)\b/i.test(text)) return 0;
  const maximum = text.match(
    /\b(?:max(?:imum)?|up to|no more than)\s+(one|two|three|\d)\s+stops?\b/i,
  );
  if (!maximum?.[1]) return undefined;
  const words: Record<string, number> = { one: 1, two: 2, three: 3 };
  return Math.min(
    3,
    words[maximum[1].toLowerCase()] ?? Number.parseInt(maximum[1], 10),
  );
}

const AIRLINE_ALIASES: Array<{ code: string; names: string[] }> = [
  { code: "BA", names: ["british airways", "BA"] },
  { code: "LH", names: ["lufthansa", "LH"] },
  { code: "QR", names: ["qatar airways", "QR"] },
  { code: "EK", names: ["emirates", "EK"] },
  { code: "SQ", names: ["singapore airlines", "SQ"] },
  { code: "TK", names: ["turkish airlines", "TK"] },
  { code: "EY", names: ["etihad", "EY"] },
  { code: "CX", names: ["cathay pacific", "cathay", "CX"] },
  { code: "QF", names: ["qantas", "QF"] },
  { code: "AF", names: ["air france", "AF"] },
  { code: "KL", names: ["KLM", "KL"] },
  { code: "LX", names: ["swiss", "swiss airlines", "LX"] },
  { code: "AY", names: ["finnair", "AY"] },
  { code: "SK", names: ["SAS", "scandinavian airlines", "SK"] },
  { code: "NH", names: ["ANA", "all nippon airways", "NH"] },
  { code: "JL", names: ["JAL", "japan airlines", "JL"] },
  { code: "KE", names: ["korean air", "KE"] },
];

const ALLIANCE_ALIASES: Array<{ name: AllianceName; aliases: string[] }> = [
  { name: "ONEWORLD", aliases: ["oneworld", "one world"] },
  { name: "SKYTEAM", aliases: ["skyteam", "sky team"] },
  { name: "STAR_ALLIANCE", aliases: ["star alliance"] },
];

function escaped(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function filterIntent(
  text: string,
  aliases: string[],
): "include" | "exclude" | undefined {
  const names = aliases.map(escaped).join("|");
  if (
    new RegExp(
      `\\b(?:avoid|excluding|exclude|without|no)\\s+(?:flights?\\s+(?:on|with)\\s+)?(?:${names})\\b`,
      "i",
    ).test(text)
  ) {
    return "exclude";
  }
  if (
    new RegExp(
      `\\b(?:on|with|using|flying\\s+(?:on|with))\\s+(?:only\\s+)?(?:${names})\\b|\\b(?:${names})\\s+only\\b`,
      "i",
    ).test(text)
  ) {
    return "include";
  }
  return undefined;
}

function parseCarrierFilters(text: string): Pick<QueryIntent, "airlines" | "alliances"> {
  const airlines = { include: [] as string[], exclude: [] as string[] };
  for (const airline of AIRLINE_ALIASES) {
    const intent = filterIntent(text, airline.names);
    if (intent) airlines[intent].push(airline.code);
  }
  const alliances = {
    include: [] as AllianceName[],
    exclude: [] as AllianceName[],
  };
  for (const alliance of ALLIANCE_ALIASES) {
    const intent = filterIntent(text, alliance.aliases);
    if (intent) alliances[intent].push(alliance.name);
  }
  return {
    ...(airlines.include.length || airlines.exclude.length ? { airlines } : {}),
    ...(alliances.include.length || alliances.exclude.length ? { alliances } : {}),
  };
}

export function parseFreeTextQuery(text: string): QueryIntent {
  const lower = text.toLowerCase();
  const businessPurpose = /\b(?:(?:on|for)\s+business|business\s+trip)\b/i.test(lower);
  const cabin: Cabin | undefined = /premium[- ]?(?:economy|econ)/i.test(lower)
    ? "PREMIUM_ECONOMY"
    : /\bfirst[- ]?(?:class|cabin)\b/i.test(lower)
      ? "FIRST"
      : (!businessPurpose && /\b(?:business|biz)(?:[- ]class)?\b/i.test(lower)) ||
          /lie[- ]flat/i.test(lower)
        ? "BUSINESS"
        : /\b(?:economy|coach)\b/i.test(lower)
          ? "ECONOMY"
          : undefined;

  const bareRoute = parseBareCityRoute(text);
  const origins = explicitLocations(text, "origin") ?? bareRoute?.origins;
  const destinations = explicitLocations(text, "destination") ?? bareRoute?.destinations;
  const departureWindow = parseDateWindow(text);
  const stayNights = parseStayNights(text);
  const passengers = parsePassengers(text);
  const maxStops = parseMaxStops(text);
  const carrierFilters = parseCarrierFilters(text);

  return {
    ...(origins ? { origins } : {}),
    ...(destinations ? { destinations } : {}),
    ...(cabin ? { cabin } : {}),
    ...(departureWindow ? { departureWindow } : {}),
    ...(stayNights ? { stayNights } : {}),
    ...(passengers ? { passengers } : {}),
    ...(maxStops !== undefined ? { maxStops } : {}),
    ...carrierFilters,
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
      ? parseLocationList(answer)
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
  const {
    origins,
    destinations,
    departureWindow,
    cabin,
    stayNights,
    passengers,
    maxStops,
  } = intent;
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
    airlines: intent.airlines ?? { include: [], exclude: [] },
    alliances: intent.alliances ?? { include: [], exclude: [] },
    passengers: {
      adults: passengers?.adults ?? 1,
      children: passengers?.children ?? 0,
      infants_in_seat: 0,
      infants_on_lap: 0,
    },
    constraints: {
      max_stops_per_direction: maxStops ?? 2,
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
