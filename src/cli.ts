#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { clarifyQuery } from "./query.js";
import { parseSearchRequest, type SearchRequest } from "./schema.js";
import { executeSearch, type ProviderName } from "./search-service.js";

function usage(): never {
  console.error(`Usage:
  flightfinder search <request.json> [--provider fixture|live] [--db <path>]
    [--results-dir <path>] [--full]
  flightfinder query "<free-text request>" [--provider fixture|live] [--yes] [--full]
  flightfinder example [output.json]

Examples:
  npm run search:fixture
  npm run search:live
  npm run dev -- query "cheapest first class return flight to a major Australian airport in March 2027, departing from a major European airport"`);
  process.exit(2);
}

function option(args: string[], name: string, fallback: string): string {
  const index = args.indexOf(name);
  if (index === -1) return fallback;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${name} requires a value`);
  return value;
}

function validateSearchOptions(args: string[]): void {
  const valueOptions = new Set(["--provider", "--db", "--results-dir"]);
  const flagOptions = new Set(["--full", "--yes"]);
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (!argument?.startsWith("--")) continue;
    if (flagOptions.has(argument)) continue;
    if (!valueOptions.has(argument)) throw new Error(`Unknown option: ${argument}`);
    const value = args[index + 1];
    if (!value || value.startsWith("--")) throw new Error(`${argument} requires a value`);
    index++;
  }
}

const example = {
  origins: ["OSL", "GOT"],
  destinations: ["HND", "NRT"],
  trip: {
    type: "round_trip",
    dates: {
      mode: "flexible",
      departure_window: { start: "2027-02-15", end: "2027-02-22" },
      stay_nights: { min: 10, max: 14, step: 2 },
    },
  },
  cabins: ["ECONOMY", "PREMIUM_ECONOMY"],
  airlines: { include: [], exclude: [] },
  alliances: { include: [], exclude: [] },
  passengers: { adults: 1, children: 0, infants_in_seat: 0, infants_on_lap: 0 },
  constraints: {
    max_stops_per_direction: 1,
    max_total_duration_minutes: 1440,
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
    airport_costs: { GOT: 900 },
  },
  search_budget: {
    max_operations: 30,
    max_parallel_searches: 2,
    max_date_candidates: 4,
    results_per_search: 2,
    verify_top: 3,
  },
};

async function runSearch(request: SearchRequest, args: string[]): Promise<void> {
  validateSearchOptions(args);
  const providerName = option(args, "--provider", "live") as ProviderName;
  if (providerName !== "fixture" && providerName !== "live") {
    throw new Error("--provider must be fixture or live");
  }
  const databasePath = resolve(option(args, "--db", ".flightfinder/history.sqlite"));
  const resultsDirectory = resolve(
    option(args, "--results-dir", ".flightfinder/results"),
  );
  const fullOutput = args.includes("--full");
  const output = await executeSearch(request, {
    providerName,
    databasePath,
    resultsDirectory,
  });
  process.stdout.write(
    `${JSON.stringify(fullOutput ? output.full : output.compact, null, 2)}\n`,
  );
}

async function main(): Promise<void> {
  const [, , command, ...args] = process.argv;
  if (command === "example") {
    const output = resolve(args[0] ?? "search.example.json");
    await writeFile(output, `${JSON.stringify(example, null, 2)}\n`);
    console.error(`Wrote ${output}`);
    return;
  }
  if (command === "query") {
    const optionIndex = args.findIndex((argument) => argument.startsWith("--"));
    const queryArguments = optionIndex === -1 ? args : args.slice(0, optionIndex);
    const text = queryArguments.join(" ").trim();
    if (!text) usage();
    const terminal = createInterface({ input: process.stdin, output: process.stderr });
    try {
      const request = await clarifyQuery(text, (question) => terminal.question(question));
      console.error(`\nInterpreted request:\n${JSON.stringify(request, null, 2)}\n`);
      if (!args.includes("--yes")) {
        const answer = (await terminal.question("Run this search? [y/N]: ")).trim().toLowerCase();
        if (answer !== "y" && answer !== "yes") {
          console.error("Search cancelled.");
          return;
        }
      }
      await runSearch(request, args);
      return;
    } finally {
      terminal.close();
    }
  }
  if (command !== "search") usage();
  const requestPath = args[0];
  if (!requestPath || requestPath.startsWith("--")) usage();
  const input = JSON.parse(await readFile(resolve(requestPath), "utf8")) as unknown;
  const request = parseSearchRequest(input);
  await runSearch(request, args);
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`flightfinder: ${message}`);
  process.exitCode = 1;
});
