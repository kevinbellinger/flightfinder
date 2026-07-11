import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { FlightProvider, SearchOutput } from "./domain.js";
import { optimizeFlights } from "./optimizer.js";
import { compactOutput } from "./presentation.js";
import { FixtureFlightProvider } from "./provider/fixture.js";
import { FliFlightProvider } from "./provider/fli.js";
import type { SearchRequest } from "./schema.js";
import { ObservationStore } from "./storage.js";

export type ProviderName = "fixture" | "live";

export type ExecuteSearchOptions = {
  providerName: ProviderName;
  databasePath?: string;
  resultsDirectory?: string;
};

export async function executeSearch(
  request: SearchRequest,
  options: ExecuteSearchOptions,
): Promise<{ full: SearchOutput; compact: ReturnType<typeof compactOutput>; resultPath: string }> {
  const provider: FlightProvider =
    options.providerName === "fixture"
      ? new FixtureFlightProvider()
      : new FliFlightProvider();
  const databasePath = resolve(options.databasePath ?? ".flightfinder/history.sqlite");
  const resultsDirectory = resolve(options.resultsDirectory ?? ".flightfinder/results");
  const store = new ObservationStore(databasePath);
  try {
    const full = await optimizeFlights(request, provider, store);
    await mkdir(resultsDirectory, { recursive: true });
    const resultPath = resolve(resultsDirectory, `${full.runId}.json`);
    const temporaryPath = `${resultPath}.tmp`;
    try {
      await writeFile(temporaryPath, `${JSON.stringify(full, null, 2)}\n`, {
        flag: "wx",
      });
      await rename(temporaryPath, resultPath);
    } finally {
      await rm(temporaryPath, { force: true });
    }
    return { full, compact: compactOutput(full, resultPath), resultPath };
  } finally {
    try {
      await provider.close?.();
    } finally {
      store.close();
    }
  }
}
