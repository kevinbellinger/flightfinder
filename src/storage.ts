import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Itinerary, ValueSignal } from "./domain.js";

type PriceRow = { price: number };

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 0 ? ((sorted[middle - 1] ?? upper) + upper) / 2 : upper;
}

function daysToDeparture(date: string): number {
  return Math.max(
    0,
    Math.ceil((Date.parse(`${date}T00:00:00Z`) - Date.now()) / 86_400_000),
  );
}

function horizonBucket(days: number): string {
  if (days <= 14) return "0-14";
  if (days <= 30) return "15-30";
  if (days <= 60) return "31-60";
  if (days <= 120) return "61-120";
  return "121+";
}

function marketKey(itinerary: Itinerary): string {
  const month = itinerary.departure.slice(0, 7);
  const stay = Math.round(
    (Date.parse(`${itinerary.return}T00:00:00Z`) -
      Date.parse(`${itinerary.departure}T00:00:00Z`)) /
      86_400_000,
  );
  return [
    itinerary.origin,
    itinerary.destination,
    itinerary.cabin,
    horizonBucket(daysToDeparture(itinerary.departure)),
    month,
    Math.floor(stay / 3) * 3,
    itinerary.totalStops,
    itinerary.currency,
  ].join("|");
}

export class ObservationStore {
  private readonly database: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.database = new DatabaseSync(path);
    this.database.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS search_runs (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        request_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS observations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id TEXT NOT NULL,
        itinerary_id TEXT NOT NULL,
        market_key TEXT NOT NULL,
        price REAL NOT NULL,
        currency TEXT NOT NULL,
        status TEXT NOT NULL,
        observed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS observations_market_time
        ON observations(market_key, observed_at);
      CREATE UNIQUE INDEX IF NOT EXISTS observations_daily
        ON observations(market_key, itinerary_id, substr(observed_at, 1, 10), status);
    `);
  }

  startRun(runId: string, provider: string, request: unknown): void {
    this.database
      .prepare(
        "INSERT INTO search_runs (id, provider, request_json, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(runId, provider, JSON.stringify(request), new Date().toISOString());
  }

  classify(itinerary: Itinerary, peerPrices: number[]): ValueSignal {
    const price = itinerary.resolvedPrice ?? itinerary.displayedPrice;
    if (price == null) {
      return {
        classification: "unknown",
        confidence: "low",
        baselineMedian: null,
        percentile: null,
        sampleSize: 0,
        savingsPercent: null,
        reason: "No comparable price was available.",
      };
    }
    const key = marketKey(itinerary);
    const resolvedRows = this.database
      .prepare(
        `SELECT price FROM observations
         WHERE market_key = ? AND status = 'resolved'
         ORDER BY observed_at DESC LIMIT 365`,
      )
      .all(key) as PriceRow[];
    const rows =
      resolvedRows.length >= 10
        ? resolvedRows
        : (this.database
            .prepare(
              `SELECT price FROM observations
               WHERE market_key = ?
               ORDER BY observed_at DESC LIMIT 365`,
            )
            .all(key) as PriceRow[]);
    const historical = rows.map((row) => row.price);
    const cohort = historical.length >= 10 ? historical : peerPrices.filter(Number.isFinite);
    if (cohort.length < 3) {
      return {
        classification: "unknown",
        confidence: "low",
        baselineMedian: cohort.length > 0 ? median(cohort) : null,
        percentile: null,
        sampleSize: cohort.length,
        savingsPercent: null,
        reason: "Too few comparable observations for a value judgment.",
      };
    }
    const baseline = median(cohort);
    const percentile = cohort.filter((value) => value <= price).length / cohort.length;
    const savingsPercent = baseline > 0 ? ((baseline - price) / baseline) * 100 : 0;
    const hasHistory = historical.length >= 10;
    const classification =
      hasHistory && percentile <= 0.05 && savingsPercent >= 20
        ? "strong_anomaly"
        : percentile <= 0.2 && savingsPercent >= 10
          ? "good_value"
          : price <= baseline
            ? "cheap"
            : "unknown";
    return {
      classification,
      confidence: hasHistory ? (historical.length >= 30 ? "high" : "medium") : "low",
      baselineMedian: baseline,
      percentile,
      sampleSize: cohort.length,
      savingsPercent,
      reason: hasHistory
        ? `Compared with ${historical.length} historical observations in the same market cohort.`
        : `Compared only with ${cohort.length} current-search peers; historical confidence is not yet available.`,
    };
  }

  save(runId: string, itinerary: Itinerary): void {
    const price = itinerary.resolvedPrice ?? itinerary.displayedPrice;
    if (price == null) return;
    this.database
      .prepare(
        `INSERT OR REPLACE INTO observations
          (run_id, itinerary_id, market_key, price, currency, status, observed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        runId,
        itinerary.id,
        marketKey(itinerary),
        price,
        itinerary.currency,
        itinerary.resolvedPrice == null ? "displayed" : "resolved",
        itinerary.observedAt,
      );
  }

  close(): void {
    this.database.close();
  }
}
