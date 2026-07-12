import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createFlightfinderServer } from "../src/web-server.js";

test("web API clarifies, confirms, runs, and lists a search", async () => {
  const directory = await mkdtemp(join(tmpdir(), "flightfinder-web-"));
  const server = createFlightfinderServer({
    providerName: "fixture",
    allowProviderOverride: false,
    databasePath: join(directory, "history.sqlite"),
    resultsDirectory: join(directory, "results"),
    webRoot: resolve("web"),
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${address.port}`;
  const call = async (path: string, init?: RequestInit) => {
    const response = await fetch(`${base}${path}`, {
      headers: { "content-type": "application/json" },
      ...init,
    });
    if (!response.ok) {
      assert.fail(`${response.status} ${await response.text()}`);
    }
    return response.json();
  };

  try {
    let job = await call("/api/jobs", {
      method: "POST",
      body: JSON.stringify({
        text: "cheapest business return from OSL to SYD in March 2027",
        providerName: "live",
      }),
    });
    assert.equal(job.status, "clarifying");
    assert.equal(job.providerName, "fixture");
    assert.equal(job.clarification.field, "stayNights");

    job = await call(`/api/jobs/${job.id}/answer`, {
      method: "POST",
      body: JSON.stringify({ answer: "12-14 nights" }),
    });
    assert.equal(job.status, "ready");
    assert.equal(job.request.cabins[0], "BUSINESS");

    job = await call(`/api/jobs/${job.id}/confirm`, {
      method: "POST",
      body: "{}",
    });
    assert.equal(job.status, "running");

    for (let attempt = 0; attempt < 50 && job.status === "running"; attempt++) {
      await new Promise((done) => setTimeout(done, 20));
      job = await call(`/api/jobs/${job.id}`);
    }
    assert.equal(job.status, "completed");
    assert.ok(job.result.results.cheapestFare);
    assert.equal(
      job.result.results.cheapestFare.directions[0].segments[0].airlineName,
      "Fixture Air",
    );

    const history = await call("/api/history");
    assert.equal(history.length, 1);
    assert.equal(history[0].runId, job.result.runId);

    const allResults = await call(`/api/results/${job.result.runId}`);
    assert.equal(allResults.candidateCount, job.result.candidateCount);
    assert.ok(allResults.candidates.length > 0);
    assert.equal(allResults.candidates[0].directions.length, 2);
    assert.equal(
      allResults.candidates[0].directions[0].segments[0].airlineName,
      "Fixture Air",
    );
    assert.deepEqual(allResults.candidates[0].airlineCodes, ["FF"]);
    assert.deepEqual(allResults.candidates[0].airlineDetails, [
      { code: "FF", name: "Fixture Air" },
    ]);
    assert.equal(allResults.candidates[0].alliance, null);
    assert.equal(JSON.stringify(allResults).includes("providerReference"), false);
    assert.deepEqual(
      allResults.candidates.map((candidate: { fare: { amount: number } }) => candidate.fare.amount),
      [...allResults.candidates]
        .map((candidate: { fare: { amount: number } }) => candidate.fare.amount)
        .sort((left: number, right: number) => left - right),
    );

    const raw = await fetch(`${base}/api/results/${job.result.runId}/raw`);
    assert.equal(raw.status, 200);
    assert.match(raw.headers.get("content-disposition") ?? "", /attachment/);
  } finally {
    await new Promise<void>((done, reject) =>
      server.close((error) => (error ? reject(error) : done())),
    );
    await rm(directory, { recursive: true, force: true });
  }
});

test("web API rejects malformed input and does not evict active jobs", async () => {
  const directory = await mkdtemp(join(tmpdir(), "flightfinder-web-capacity-"));
  const server = createFlightfinderServer({
    providerName: "fixture",
    allowProviderOverride: false,
    maxJobs: 1,
    databasePath: join(directory, "history.sqlite"),
    resultsDirectory: join(directory, "results"),
    webRoot: resolve("web"),
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const malformed = await fetch(`${base}/api/jobs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    assert.equal(malformed.status, 400);

    const invalid = await fetch(`${base}/api/jobs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text: "economy return from OSL to LHR in March 2025 for 5 nights",
      }),
    });
    assert.equal(invalid.status, 422);

    const first = await fetch(`${base}/api/jobs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "business flights" }),
    });
    assert.equal(first.status, 201);

    const second = await fetch(`${base}/api/jobs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "first class flights" }),
    });
    assert.equal(second.status, 503);
  } finally {
    await new Promise<void>((done, reject) =>
      server.close((error) => (error ? reject(error) : done())),
    );
    await rm(directory, { recursive: true, force: true });
  }
});
