import type { AllianceName } from "./domain.js";

const MEMBERS: Record<AllianceName, readonly string[]> = {
  ONEWORLD: [
    "AA", "AS", "BA", "CX", "AY", "IB", "JL", "MH", "WY", "QF", "QR", "AT",
    "RJ", "UL", "FJ",
  ],
  SKYTEAM: [
    "AR", "AM", "UX", "AF", "CI", "MU", "GA", "KQ", "KL", "KE", "ME", "SV",
    "SK", "RO", "VN", "VS", "MF",
  ],
  STAR_ALLIANCE: [
    "A3", "AC", "CA", "AI", "NZ", "NH", "OZ", "OS", "AV", "SN", "CM", "OU",
    "MS", "ET", "BR", "LO", "LH", "SQ", "SA", "LX", "TP", "TG", "TK", "UA",
    "ZH",
  ],
};

const ALLIANCE_BY_AIRLINE = new Map(
  Object.entries(MEMBERS).flatMap(([alliance, airlines]) =>
    airlines.map((airline) => [airline, alliance as AllianceName] as const),
  ),
);

export function airlineAlliance(code: string): AllianceName | null {
  return ALLIANCE_BY_AIRLINE.get(code.toUpperCase()) ?? null;
}

export function itineraryAlliance(codes: string[]): AllianceName | null {
  if (codes.length === 0) return null;
  const alliances = codes.map(airlineAlliance);
  const first = alliances[0];
  return first && alliances.every((alliance) => alliance === first) ? first : null;
}
