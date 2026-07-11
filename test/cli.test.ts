import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { test } from "node:test";

const execFileAsync = promisify(execFile);

function future(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

test("CLI emits machine-readable recommendations and persists history", async () => {
  const directory = await mkdtemp(join(tmpdir(), "flightfinder-"));
  const requestPath = join(directory, "request.json");
  const databasePath = join(directory, "history.sqlite");
  await writeFile(
    requestPath,
    JSON.stringify({
      origins: ["OSL"],
      destinations: ["LHR"],
      trip: {
        type: "round_trip",
        dates: {
          mode: "exact",
          pairs: [{ departure: future(40), return: future(45) }],
        },
      },
      cabins: ["ECONOMY"],
      search_budget: {
        max_operations: 3,
        max_parallel_searches: 1,
        max_date_candidates: 1,
        results_per_search: 1,
        verify_top: 1,
      },
    }),
  );
  try {
    const { stdout } = await execFileAsync(
      process.execPath,
      [
        resolve("node_modules/tsx/dist/cli.mjs"),
        "src/cli.ts",
        "search",
        requestPath,
        "--provider",
        "fixture",
        "--db",
        databasePath,
        "--results-dir",
        join(directory, "results"),
      ],
      { cwd: resolve(".") },
    );
    const output = JSON.parse(stdout) as {
      runId: string;
      provider: string;
      results: { cheapestFare: unknown };
      fullResultsFile: string;
    };
    assert.equal(output.provider, "fixture");
    assert.ok(output.results.cheapestFare);
    assert.equal(
      output.fullResultsFile,
      join(directory, "results", `${output.runId}.json`),
    );
    assert.ok((await readFile(databasePath)).byteLength > 0);
    await assert.rejects(
      execFileAsync(
        process.execPath,
        [
          resolve("node_modules/tsx/dist/cli.mjs"),
          "src/cli.ts",
          "search",
          requestPath,
          "--providr",
          "fixture",
        ],
        { cwd: resolve(".") },
      ),
      /Unknown option: --providr/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
