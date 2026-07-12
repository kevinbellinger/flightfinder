import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { cabinCorrectBookingUrl } from "../booking-url.js";
import type {
  DateDiscoveryRequest,
  Direction,
  DiscoveredDate,
  FlightProvider,
  FlightSearchRequest,
  Itinerary,
  Offer,
  ProviderSearchResult,
} from "../domain.js";

type RpcResponse = {
  id: number | null;
  result?: unknown;
  error?: string;
};

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
};

type BridgeItinerary = {
  directions: Direction[];
  displayedPrice: number | null;
  currency: string;
  bookingUrl: string | null;
  providerReference: string;
};

function rpcTimeoutMs(): number {
  const configured = Number.parseInt(
    process.env.FLIGHTFINDER_RPC_TIMEOUT_MS ?? "",
    10,
  );
  return Number.isFinite(configured) && configured > 0 ? configured : 120_000;
}

function httpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function isFlightSegment(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const segment = value as Partial<Direction["segments"][number]>;
  return (
    typeof segment.airline === "string" &&
    (segment.airlineName === null || typeof segment.airlineName === "string") &&
    (segment.operatingAirline === null || typeof segment.operatingAirline === "string") &&
    (segment.operatingAirlineName === null ||
      typeof segment.operatingAirlineName === "string") &&
    typeof segment.flightNumber === "string" &&
    (segment.operatingFlightNumber === null ||
      typeof segment.operatingFlightNumber === "string") &&
    typeof segment.origin === "string" &&
    (segment.originName === null || typeof segment.originName === "string") &&
    typeof segment.destination === "string" &&
    (segment.destinationName === null || typeof segment.destinationName === "string") &&
    typeof segment.departureTime === "string" &&
    typeof segment.arrivalTime === "string" &&
    typeof segment.durationMinutes === "number" &&
    Number.isFinite(segment.durationMinutes) &&
    (segment.aircraft === null || typeof segment.aircraft === "string") &&
    (segment.legroom === null || typeof segment.legroom === "string") &&
    typeof segment.overnight === "boolean"
  );
}

function locateBridge(): string {
  const candidates = [
    resolve(process.cwd(), "python/fli_bridge.py"),
    fileURLToPath(new URL("../../python/fli_bridge.py", import.meta.url)),
    fileURLToPath(new URL("../../../python/fli_bridge.py", import.meta.url)),
  ];
  const path = candidates.find(existsSync);
  if (!path) throw new Error("Could not locate python/fli_bridge.py");
  return path;
}

function locatePython(bridge: string): string {
  const projectRoot = resolve(bridge, "../..");
  const candidates = [
    process.env.FLIGHTFINDER_PYTHON,
    resolve(projectRoot, ".venv/bin/python"),
  ].filter((value): value is string => Boolean(value));
  const path = candidates.find(existsSync);
  if (!path) {
    throw new Error(
      "The live provider is not installed. Install uv, then run `uv sync`, or set FLIGHTFINDER_PYTHON.",
    );
  }
  return path;
}

function isBridgeItinerary(value: unknown): value is BridgeItinerary {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<BridgeItinerary>;
  return (
    Array.isArray(item.directions) &&
    item.directions.every(
      (direction) =>
        direction != null &&
        typeof direction === "object" &&
        typeof (direction as Partial<Direction>).durationMinutes === "number" &&
        Number.isFinite((direction as Partial<Direction>).durationMinutes) &&
        typeof (direction as Partial<Direction>).stops === "number" &&
        Number.isInteger((direction as Partial<Direction>).stops) &&
        typeof (direction as Partial<Direction>).selfTransfer === "boolean" &&
        typeof (direction as Partial<Direction>).mixedCabin === "boolean" &&
        typeof (direction as Partial<Direction>).overnightLayover === "boolean" &&
        Array.isArray((direction as Partial<Direction>).segments) &&
        (direction as Partial<Direction>).segments?.every(isFlightSegment) === true,
    ) &&
    (item.displayedPrice === null ||
      (typeof item.displayedPrice === "number" && Number.isFinite(item.displayedPrice))) &&
    typeof item.currency === "string" &&
    (item.bookingUrl === null || typeof item.bookingUrl === "string") &&
    typeof item.providerReference === "string"
  );
}

function isDiscoveredDate(value: unknown): value is DiscoveredDate {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<DiscoveredDate>;
  return (
    typeof item.departure === "string" &&
    typeof item.return === "string" &&
    typeof item.price === "number" &&
    Number.isFinite(item.price) &&
    typeof item.currency === "string"
  );
}

function isOffer(value: unknown): value is Offer {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<Offer>;
  return (
    typeof item.seller === "string" &&
    typeof item.price === "number" &&
    Number.isFinite(item.price) &&
    typeof item.currency === "string" &&
    (item.fareName === null || typeof item.fareName === "string") &&
    (item.bookingUrl === null || typeof item.bookingUrl === "string") &&
    typeof item.airlineDirect === "boolean" &&
    item.status === "resolved"
  );
}

function fingerprint(item: BridgeItinerary, cabin: string): string {
  const segments = item.directions.flatMap((direction) =>
    direction.segments.map((segment) =>
      [
        segment.airline,
        segment.flightNumber,
        segment.departureTime,
        segment.arrivalTime,
      ].join(":"),
    ),
  );
  return createHash("sha256").update(`${cabin}|${segments.join("|")}`).digest("hex");
}

class PythonBridge {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, PendingRequest>();
  private nextId = 1;
  private stderr = "";
  private unavailable = false;

  constructor() {
    const bridge = locateBridge();
    this.child = spawn(locatePython(bridge), [bridge], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        FLI_TIMEOUT: process.env.FLI_TIMEOUT ?? "45",
      },
    });
    const lines = createInterface({ input: this.child.stdout });
    lines.on("line", (line) => {
      let response: RpcResponse;
      try {
        response = JSON.parse(line) as RpcResponse;
      } catch {
        this.rejectAll(new Error(`Invalid response from Python provider: ${line}`));
        return;
      }
      if (response.id == null) return;
      const pending = this.pending.get(response.id);
      if (!pending) return;
      this.pending.delete(response.id);
      clearTimeout(pending.timeout);
      if (response.error) pending.reject(new Error(response.error));
      else pending.resolve(response.result);
    });
    this.child.stderr.on("data", (chunk: Buffer) => {
      this.stderr = `${this.stderr}${chunk.toString()}`.slice(-8_000);
    });
    this.child.once("error", (error) => {
      this.unavailable = true;
      this.rejectAll(error);
    });
    this.child.once("exit", (code, signal) => {
      this.unavailable = true;
      if (this.pending.size === 0) return;
      this.rejectAll(
        new Error(
          `Python provider exited (${signal ?? code ?? "unknown"})${
            this.stderr ? `: ${this.stderr.trim()}` : ""
          }`,
        ),
      );
    });
  }

  get closed(): boolean {
    return this.unavailable || this.child.exitCode != null;
  }

  call(method: string, data: unknown): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(new Error("Python provider is not running"));
    }
    const id = this.nextId++;
    return new Promise((resolvePromise, reject) => {
      const timeout = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        const error = new Error(
          `Python provider ${method} call timed out after ${rpcTimeoutMs()} ms`,
        );
        reject(error);
        this.unavailable = true;
        this.rejectAll(
          new Error(`Python provider restarted after a timed-out ${method} call`),
        );
        this.child.kill();
      }, rpcTimeoutMs());
      this.pending.set(id, { resolve: resolvePromise, reject, timeout });
      this.child.stdin.write(`${JSON.stringify({ id, method, data })}\n`, (error) => {
        if (!error) return;
        const pending = this.pending.get(id);
        if (!pending) return;
        clearTimeout(pending.timeout);
        this.pending.delete(id);
        reject(error);
      });
    });
  }

  async close(): Promise<void> {
    if (this.child.exitCode != null) return;
    this.unavailable = true;
    this.child.stdin.end();
    await new Promise<void>((resolvePromise) => {
      const timeout = setTimeout(() => {
        this.child.kill();
      }, 5_000);
      this.child.once("exit", () => {
        clearTimeout(timeout);
        resolvePromise();
      });
    });
  }

  private rejectAll(error: Error): void {
    for (const request of this.pending.values()) {
      clearTimeout(request.timeout);
      request.reject(error);
    }
    this.pending.clear();
  }
}

export class FliFlightProvider implements FlightProvider {
  readonly name = "fli";
  private bridge: PythonBridge | null = null;

  private rpc(): PythonBridge {
    if (!this.bridge || this.bridge.closed) this.bridge = new PythonBridge();
    return this.bridge;
  }

  async discoverDates(request: DateDiscoveryRequest): Promise<DiscoveredDate[]> {
    const response = await this.rpc().call("discover", request);
    if (!Array.isArray(response) || !response.every(isDiscoveredDate)) {
      throw new Error("Python provider returned an invalid date-discovery response");
    }
    return response;
  }

  async search(request: FlightSearchRequest): Promise<ProviderSearchResult> {
    const response = await this.rpc().call("search", request);
    if (!Array.isArray(response) || !response.every(isBridgeItinerary)) {
      throw new Error("Python provider returned an invalid flight-search response");
    }
    const itineraries = response.map((item): Itinerary => {
      const id = fingerprint(item, request.cabin);
      const bookingUrl = cabinCorrectBookingUrl(item.bookingUrl, request.cabin);
      const displayOffers: Offer[] =
        item.displayedPrice == null
          ? []
          : [
              {
                seller: "Google Flights",
                price: item.displayedPrice,
                currency: item.currency,
                fareName: null,
                bookingUrl,
                airlineDirect: false,
                status: "displayed",
              },
            ];
      return {
        ...request,
        id,
        origin:
          item.directions[0]?.segments[0]?.origin ?? request.origins.join(","),
        destination:
          item.directions[0]?.segments.at(-1)?.destination ??
          request.destinations.join(","),
        provider: this.name,
        observedAt: new Date().toISOString(),
        directions: item.directions,
        offers: displayOffers,
        displayedPrice: item.displayedPrice,
        resolvedPrice: null,
        currency: item.currency,
        bookingUrl,
        verificationError: null,
        totalDurationMinutes: item.directions.reduce(
          (sum, direction) => sum + direction.durationMinutes,
          0,
        ),
        totalStops: item.directions.reduce(
          (sum, direction) => sum + direction.stops,
          0,
        ),
        selfTransfer: item.directions.some((direction) => direction.selfTransfer),
        mixedCabin: item.directions.some((direction) => direction.mixedCabin),
        cost: null,
        valueSignal: null,
        providerReference: item.providerReference,
      };
    });
    return {
      itineraries,
      warnings: itineraries.some((item) => item.displayedPrice == null)
        ? ["Some fares have no displayed price and require booking-option resolution."]
        : [],
    };
  }

  async verify(itinerary: Itinerary): Promise<Itinerary> {
    try {
      const response = await this.rpc().call("verify", {
        providerReference: itinerary.providerReference,
        currency: itinerary.currency,
      });
      if (!Array.isArray(response) || !response.every(isOffer)) {
        throw new Error("Python provider returned an invalid booking response");
      }
      const offers = response
        .filter((offer) => offer.currency === itinerary.currency)
        .map((offer) => ({
          ...offer,
          bookingUrl: cabinCorrectBookingUrl(
            httpUrl(offer.bookingUrl),
            itinerary.cabin,
          ),
        }))
        .sort((left, right) => left.price - right.price);
      const resolved = offers[0];
      if (!resolved) {
        return { ...itinerary, verificationError: "No same-currency booking options returned" };
      }
      return {
        ...itinerary,
        offers: [...offers, ...itinerary.offers],
        resolvedPrice: resolved.price,
        bookingUrl:
          httpUrl(resolved.bookingUrl) ?? itinerary.bookingUrl,
        verificationError: null,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ...itinerary, verificationError: `Booking resolution failed: ${message}` };
    }
  }

  async discard(itineraries: Itinerary[]): Promise<void> {
    if (!this.bridge || itineraries.length === 0) return;
    await this.bridge.call("discard", {
      providerReferences: itineraries.map((item) => item.providerReference),
    });
  }

  async close(): Promise<void> {
    try {
      await this.bridge?.close();
    } finally {
      this.bridge = null;
    }
  }
}
