export const MAJOR_EUROPEAN_AIRPORTS = [
  "LHR", "CDG", "FRA", "AMS", "MAD", "BCN", "ZRH", "VIE", "CPH", "OSL",
];
export const MAJOR_AUSTRALIAN_AIRPORTS = ["SYD", "MEL", "BNE", "PER", "ADL"];
export const MAJOR_SOUTHEAST_ASIAN_AIRPORTS = [
  "SIN", "BKK", "KUL", "CGK", "MNL", "SGN", "HAN", "DPS", "KTI", "VTE",
];
export const MAJOR_ASIAN_CAPITAL_AIRPORTS = [
  "HND", "NRT", "ICN", "PEK", "TPE", "SIN", "BKK", "KUL", "CGK", "MNL",
  "HAN", "DEL", "KTM", "DAC", "CMB", "KTI", "VTE",
];
export const MAJOR_ASIAN_AIRPORTS = [
  "HND", "NRT", "ICN", "PEK", "PVG", "HKG", "TPE", "SIN", "BKK", "KUL",
  "CGK", "MNL", "SGN", "HAN", "DPS", "DEL", "BOM", "CMB", "KTM", "DAC",
];

const REGION_AIRPORTS: Array<{ pattern: RegExp; airports: string[] }> = [
  {
    pattern: /^(?:major )?(?:south ?east asian|southeast asian|se asian|asean)$/,
    airports: MAJOR_SOUTHEAST_ASIAN_AIRPORTS,
  },
  {
    pattern: /^(?:major )?asian capitals?$/,
    airports: MAJOR_ASIAN_CAPITAL_AIRPORTS,
  },
  {
    pattern: /^(?:major )?(?:asian|asia)$/,
    airports: MAJOR_ASIAN_AIRPORTS,
  },
  {
    pattern: /^(?:major )?(?:east asian|east asia)$/,
    airports: ["HND", "NRT", "ICN", "PEK", "PVG", "HKG", "TPE"],
  },
  {
    pattern: /^(?:major )?(?:south asian|south asia)$/,
    airports: ["DEL", "BOM", "CMB", "KTM", "DAC"],
  },
  {
    pattern: /^(?:major )?(?:european|europe)$/,
    airports: MAJOR_EUROPEAN_AIRPORTS,
  },
  {
    pattern: /^(?:major )?(?:uk|british|united kingdom|uk and ireland)$/,
    airports: ["LHR", "LGW", "MAN", "EDI", "DUB"],
  },
  {
    pattern: /^(?:major )?(?:mediterranean|southern european|southern europe)$/,
    airports: ["LIS", "BCN", "MAD", "FCO", "ATH", "IST", "MLA"],
  },
  {
    pattern: /^(?:major )?(?:nordic|nordics|scandinavian|scandinavia)$/,
    airports: ["CPH", "OSL", "ARN", "HEL", "KEF"],
  },
  {
    pattern: /^(?:major )?(?:middle eastern|middle east|gulf)$/,
    airports: ["DXB", "AUH", "DOH", "IST", "RUH", "JED", "TLV"],
  },
  {
    pattern: /^(?:major )?(?:north american|north america|us|usa|canadian|canada)$/,
    airports: ["JFK", "EWR", "LAX", "SFO", "ORD", "MIA", "YYZ", "YVR"],
  },
  {
    pattern: /^(?:major )?(?:south american|south america|latin american|latin america)$/,
    airports: ["GRU", "GIG", "EZE", "SCL", "LIM", "BOG"],
  },
  {
    pattern: /^(?:major )?(?:central american|central america)$/,
    airports: ["MEX", "CUN", "SJO", "PTY"],
  },
  {
    pattern: /^(?:major )?(?:caribbean|caribbean islands)$/,
    airports: ["NAS", "MBJ", "PUJ", "SJU", "BGI", "AUA", "CUR"],
  },
  {
    pattern: /^(?:major )?(?:african|africa)$/,
    airports: ["JNB", "CPT", "NBO", "CAI", "ADD", "CMN"],
  },
  {
    pattern: /^(?:major )?(?:australian|australia)$/,
    airports: MAJOR_AUSTRALIAN_AIRPORTS,
  },
  {
    pattern: /^(?:major )?(?:oceania|australia and new zealand|australasian)$/,
    airports: [...MAJOR_AUSTRALIAN_AIRPORTS, "AKL"],
  },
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
  reykjavik: ["KEF"],
  rome: ["FCO"],
  milan: ["MXP"],
  berlin: ["BER"],
  munich: ["MUC"],
  brussels: ["BRU"],
  dublin: ["DUB"],
  lisbon: ["LIS"],
  athens: ["ATH"],
  prague: ["PRG"],
  budapest: ["BUD"],
  warsaw: ["WAW"],
  manchester: ["MAN"],
  edinburgh: ["EDI"],
  malta: ["MLA"],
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
  dili: ["DIL"],
  tokyo: ["HND", "NRT"],
  seoul: ["ICN"],
  beijing: ["PEK"],
  shanghai: ["PVG"],
  taipei: ["TPE"],
  "hong kong": ["HKG"],
  "new delhi": ["DEL"],
  delhi: ["DEL"],
  mumbai: ["BOM"],
  kathmandu: ["KTM"],
  dhaka: ["DAC"],
  colombo: ["CMB"],
  dubai: ["DXB"],
  "abu dhabi": ["AUH"],
  doha: ["DOH"],
  istanbul: ["IST"],
  riyadh: ["RUH"],
  jeddah: ["JED"],
  "tel aviv": ["TLV"],
  "new york": ["JFK", "EWR"],
  "new york city": ["JFK", "EWR"],
  nyc: ["JFK", "EWR"],
  "los angeles": ["LAX"],
  "san francisco": ["SFO"],
  chicago: ["ORD"],
  miami: ["MIA"],
  toronto: ["YYZ"],
  vancouver: ["YVR"],
  "sao paulo": ["GRU"],
  "rio de janeiro": ["GIG"],
  rio: ["GIG"],
  "buenos aires": ["EZE"],
  santiago: ["SCL"],
  lima: ["LIM"],
  bogota: ["BOG"],
  "mexico city": ["MEX"],
  cancun: ["CUN"],
  "san jose costa rica": ["SJO"],
  "panama city": ["PTY"],
  nassau: ["NAS"],
  "montego bay": ["MBJ"],
  "punta cana": ["PUJ"],
  "san juan": ["SJU"],
  aruba: ["AUA"],
  curacao: ["CUR"],
  johannesburg: ["JNB"],
  "cape town": ["CPT"],
  nairobi: ["NBO"],
  cairo: ["CAI"],
  "addis ababa": ["ADD"],
  casablanca: ["CMN"],
  sydney: ["SYD"],
  melbourne: ["MEL"],
  brisbane: ["BNE"],
  perth: ["PER"],
  adelaide: ["ADL"],
  auckland: ["AKL"],
};

function normalizeLocation(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[.']/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseLocationList(value: string): string[] | undefined {
  const normalized = normalizeLocation(value)
    .replace(/^(?:a|an|the)\s+/, "")
    .replace(/\s+(?:airports?|hubs?|destinations?|cities)$/, "");
  const region = REGION_AIRPORTS.find(({ pattern }) => pattern.test(normalized));
  if (region) return region.airports;
  const exactCity = CITY_AIRPORTS[normalized];
  if (exactCity) return exactCity;

  const codeTokens = value
    .toUpperCase()
    .split(/[\s,/;]+/)
    .filter(Boolean);
  if (
    codeTokens.length > 0 &&
    codeTokens.every((code) => /^[A-Z0-9]{3}$/.test(code))
  ) {
    return [...new Set(codeTokens)];
  }

  const locations = value
    .split(/\s*(?:,|;|\bor\b|\band\b|\/)\s*/i)
    .map((location) =>
      normalizeLocation(location)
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

export function parseBareCityRoute(
  text: string,
): { origins: string[]; destinations: string[] } | undefined {
  const codeRoute = text.match(/\b([A-Z0-9]{3})\s+(?:to|→)\s+([A-Z0-9]{3})\b/i);
  if (codeRoute?.[1] && codeRoute[2]) {
    return { origins: [codeRoute[1].toUpperCase()], destinations: [codeRoute[2].toUpperCase()] };
  }
  const normalized = normalizeLocation(text);
  const aliases = Object.keys(CITY_AIRPORTS).sort((left, right) => right.length - left.length);
  for (const origin of aliases) {
    for (const destination of aliases) {
      if (origin === destination) continue;
      if (normalized.includes(`${origin} to ${destination}`)) {
        return {
          origins: CITY_AIRPORTS[origin]!,
          destinations: CITY_AIRPORTS[destination]!,
        };
      }
    }
  }
  return undefined;
}
