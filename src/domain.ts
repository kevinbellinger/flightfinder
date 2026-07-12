export const CABINS = ["ECONOMY", "PREMIUM_ECONOMY", "BUSINESS", "FIRST"] as const;
export type Cabin = (typeof CABINS)[number];

export type DatePair = {
  departure: string;
  return: string;
};

export type SearchTask = DatePair & {
  origins: string[];
  destinations: string[];
  cabin: Cabin;
  reconnaissancePrice: number | null;
};

export type DateDiscoveryRequest = {
  origins: string[];
  destinations: string[];
  startDate: string;
  endDate: string;
  stayNights: number;
  cabin: Cabin;
  currency: string;
  country: string;
  language: string;
  passengers: PassengerCounts;
  maxStops: number;
  airlineFilters: CarrierFilters;
  allianceFilters: AllianceFilters;
};

export type FlightSearchRequest = SearchTask & {
  currency: string;
  country: string;
  language: string;
  passengers: PassengerCounts;
  maxStops: number;
  maxResults: number;
  airlineFilters: CarrierFilters;
  allianceFilters: AllianceFilters;
};

export type PassengerCounts = {
  adults: number;
  children: number;
  infantsInSeat: number;
  infantsOnLap: number;
};

export type CarrierFilters = {
  include: string[];
  exclude: string[];
};

export type AllianceName = "ONEWORLD" | "SKYTEAM" | "STAR_ALLIANCE";

export type AllianceFilters = {
  include: AllianceName[];
  exclude: AllianceName[];
};

export type DiscoveredDate = DatePair & {
  price: number;
  currency: string;
};

export type FlightSegment = {
  airline: string;
  airlineName: string | null;
  operatingAirline: string | null;
  operatingAirlineName: string | null;
  flightNumber: string;
  operatingFlightNumber: string | null;
  origin: string;
  originName: string | null;
  destination: string;
  destinationName: string | null;
  departureTime: string;
  arrivalTime: string;
  durationMinutes: number;
  aircraft: string | null;
  legroom: string | null;
  overnight: boolean;
};

export type Direction = {
  segments: FlightSegment[];
  durationMinutes: number;
  stops: number;
  selfTransfer: boolean;
  mixedCabin: boolean;
  overnightLayover: boolean;
};

export type Offer = {
  seller: string;
  price: number;
  currency: string;
  fareName: string | null;
  bookingUrl: string | null;
  airlineDirect: boolean;
  status: "displayed" | "resolved";
};

export type CostBreakdown = {
  fare: number;
  airportCosts: number;
  timeCost: number;
  stopPenalty: number;
  selfTransferPenalty: number;
  knownMonetaryCost: number;
  generalizedCost: number;
  unknownComponents: string[];
};

export type ValueSignal = {
  classification: "unknown" | "cheap" | "good_value" | "strong_anomaly";
  confidence: "low" | "medium" | "high";
  baselineMedian: number | null;
  percentile: number | null;
  sampleSize: number;
  savingsPercent: number | null;
  reason: string;
};

export type Itinerary = DatePair & {
  id: string;
  origin: string;
  destination: string;
  cabin: Cabin;
  reconnaissancePrice: number | null;
  provider: string;
  observedAt: string;
  directions: Direction[];
  offers: Offer[];
  displayedPrice: number | null;
  resolvedPrice: number | null;
  currency: string;
  bookingUrl: string | null;
  verificationError: string | null;
  totalDurationMinutes: number;
  totalStops: number;
  selfTransfer: boolean;
  mixedCabin: boolean;
  cost: CostBreakdown | null;
  valueSignal: ValueSignal | null;
  providerReference: string;
};

export type ProviderSearchResult = {
  itineraries: Itinerary[];
  warnings: string[];
};

export interface FlightProvider {
  readonly name: string;
  discoverDates(request: DateDiscoveryRequest): Promise<DiscoveredDate[]>;
  search(request: FlightSearchRequest): Promise<ProviderSearchResult>;
  verify(itinerary: Itinerary): Promise<Itinerary>;
  discard?(itineraries: Itinerary[]): Promise<void>;
  close?(): Promise<void>;
}

export type Coverage = {
  theoreticalSearchTasks: number;
  plannedSearchTasks: number;
  completedSearchTasks: number;
  failedSearchTasks: number;
  dateDiscoveryOperations: number;
  verificationOperations: number;
  budgetExhausted: boolean;
  searchedRoutes: string[];
  searchedDatePairs: DatePair[];
  searchedCabins: Cabin[];
  errors: string[];
  warnings: string[];
};

export type SearchOutput = {
  runId: string;
  provider: string;
  generatedAt: string;
  request: unknown;
  recommendations: {
    cheapestFare: Itinerary | null;
    cheapestVerified: Itinerary | null;
    bestOverall: Itinerary | null;
    shortest: Itinerary | null;
    bestByCabin: Partial<Record<Cabin, Itinerary>>;
    paretoFrontier: Itinerary[];
    anomalies: Itinerary[];
  };
  candidates: Itinerary[];
  coverage: Coverage;
  disclaimer: string;
};
