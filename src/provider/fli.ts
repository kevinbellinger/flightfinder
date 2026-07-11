import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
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

type BridgeItinerary = {
  directions: Direction[];
  displayedPrice: number | null;
  currency: string;
  bookingUrl: string | null;
  providerReference: string;
};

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
        typeof (direction as Partial<Direction>).stops === "number" &&
        Array.isArray((direction as Partial<Direction>).segments),
    ) &&
    typeof item.currency === "string" &&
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
    typeof item.currency === "string"
  );
}

function isOffer(value: unknown): value is Offer {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<Offer>;
  return (
    typeof item.seller === "string" &&
    typeof item.price === "number" &&
    typeof item.currency === "string" &&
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
  private readonly pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  private nextId = 1;
  private stderr = "";

  constructor() {
    const bridge = locateBridge();
    this.child = spawn(locatePython(bridge), [bridge], {
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        FLI_TIMEOUT: process.env.FLI_TIMEOUT ?? "20",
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
      if (response.error) pending.reject(new Error(response.error));
      else pending.resolve(response.result);
    });
    this.child.stderr.on("data", (chunk: Buffer) => {
      this.stderr = `${this.stderr}${chunk.toString()}`.slice(-8_000);
    });
    this.child.once("error", (error) => this.rejectAll(error));
    this.child.once("exit", (code, signal) => {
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

  call(method: string, data: unknown): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolvePromise, reject) => {
      this.pending.set(id, { resolve: resolvePromise, reject });
      this.child.stdin.write(`${JSON.stringify({ id, method, data })}\n`, (error) => {
        if (!error) return;
        this.pending.delete(id);
        reject(error);
      });
    });
  }

  async close(): Promise<void> {
    if (this.child.exitCode != null) return;
    this.child.stdin.end();
    await new Promise<void>((resolvePromise) => {
      this.child.once("exit", () => resolvePromise());
    });
  }

  private rejectAll(error: Error): void {
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
  }
}

export class FliFlightProvider implements FlightProvider {
  readonly name = "fli";
  private bridge: PythonBridge | null = null;

  private rpc(): PythonBridge {
    this.bridge ??= new PythonBridge();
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
      const displayOffers: Offer[] =
        item.displayedPrice == null
          ? []
          : [
              {
                seller: "Google Flights",
                price: item.displayedPrice,
                currency: item.currency,
                fareName: null,
                bookingUrl: item.bookingUrl,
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
        bookingUrl: item.bookingUrl,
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
          resolved.bookingUrl?.startsWith("http") === true
            ? resolved.bookingUrl
            : itinerary.bookingUrl,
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
    await this.bridge?.close();
    this.bridge = null;
  }
}
