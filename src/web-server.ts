import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  applyClarification,
  nextClarification,
  parseFreeTextQuery,
  queryIntentToRequest,
  type Clarification,
  type QueryIntent,
} from "./query.js";
import type { SearchOutput } from "./domain.js";
import {
  allResultsOutput,
  compactOutput,
  type CompactOutput,
} from "./presentation.js";
import type { SearchRequest } from "./schema.js";
import { executeSearch, type ProviderName } from "./search-service.js";

type JobStatus = "clarifying" | "ready" | "running" | "completed" | "failed";

type Message = {
  role: "user" | "assistant";
  text: string;
};

type SearchJob = {
  id: string;
  providerName: ProviderName;
  status: JobStatus;
  intent: QueryIntent;
  clarification: Clarification | null;
  request: SearchRequest | null;
  result: CompactOutput | null;
  error: string | null;
  messages: Message[];
  createdAt: string;
  updatedAt: string;
};

export type WebServerOptions = {
  providerName?: ProviderName;
  allowProviderOverride?: boolean;
  databasePath?: string;
  resultsDirectory?: string;
  webRoot?: string;
  maxJobs?: number;
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
  });
  response.end(JSON.stringify(body));
}

function isStoredSearchOutput(value: unknown): value is SearchOutput {
  if (!value || typeof value !== "object") return false;
  const output = value as Partial<SearchOutput>;
  return (
    typeof output.runId === "string" &&
    typeof output.provider === "string" &&
    typeof output.generatedAt === "string" &&
    Array.isArray(output.candidates) &&
    output.recommendations != null &&
    typeof output.recommendations === "object" &&
    output.coverage != null &&
    typeof output.coverage === "object"
  );
}

async function readStoredResult(
  resultsDirectory: string,
  id: string,
): Promise<{ output: SearchOutput; contents: string }> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    throw new HttpError(400, "Invalid result id");
  }
  const path = resolve(resultsDirectory, `${id}.json`);
  if (!existsSync(path)) throw new HttpError(404, "Result not found");
  const metadata = await stat(path);
  if (metadata.size > 50_000_000) throw new HttpError(413, "Stored result is too large");
  const contents = await readFile(path, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents) as unknown;
  } catch {
    throw new HttpError(500, "Stored result is corrupt");
  }
  if (!isStoredSearchOutput(parsed) || parsed.runId !== id) {
    throw new HttpError(500, "Stored result has an invalid structure");
  }
  return { output: parsed, contents };
}

async function requestBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += value.length;
    if (size > 1_000_000) throw new HttpError(413, "Request body is too large");
    chunks.push(value);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new HttpError(400, "Request body must be valid JSON");
  }
}

function objectBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "Expected a JSON object");
  }
  return value as Record<string, unknown>;
}

function publicJob(job: SearchJob) {
  return {
    id: job.id,
    providerName: job.providerName,
    status: job.status,
    clarification: job.clarification,
    request: job.request,
    result: job.result,
    error: job.error,
    messages: job.messages,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

function requestFromIntent(intent: QueryIntent): SearchRequest {
  try {
    return queryIntentToRequest(intent);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new HttpError(422, `The interpreted request is invalid: ${message}`);
  }
}

async function history(resultsDirectory: string): Promise<CompactOutput[]> {
  if (!existsSync(resultsDirectory)) return [];
  const files = (await readdir(resultsDirectory))
    .filter((name) => /^[a-f0-9-]+\.json$/i.test(name))
    .sort()
    .reverse();
  const outputs: CompactOutput[] = [];
  for (const file of files) {
    try {
      const full = JSON.parse(await readFile(resolve(resultsDirectory, file), "utf8"));
      const compact = compactOutput(full);
      outputs.push({
        ...compact,
        fullResultsFile: `/api/results/${compact.runId}`,
      });
    } catch (error) {
      console.error(`Could not read result history file ${file}:`, error);
    }
  }
  return outputs
    .sort((left, right) => right.generatedAt.localeCompare(left.generatedAt))
    .slice(0, 50);
}

function locateWebRoot(explicit?: string): string {
  const candidates = [
    explicit,
    resolve(process.cwd(), "web"),
    resolve(import.meta.dirname, "../web"),
    resolve(import.meta.dirname, "../../web"),
  ].filter((value): value is string => Boolean(value));
  const root = candidates.find((candidate) => existsSync(resolve(candidate, "index.html")));
  if (!root) throw new Error("Could not locate web/index.html");
  return root;
}

export function createFlightfinderServer(options: WebServerOptions = {}): Server {
  const jobs = new Map<string, SearchJob>();
  const databasePath = resolve(options.databasePath ?? ".flightfinder/history.sqlite");
  const resultsDirectory = resolve(options.resultsDirectory ?? ".flightfinder/results");
  const webRoot = locateWebRoot(options.webRoot);
  const defaultProvider = options.providerName ?? "live";
  const allowProviderOverride = options.allowProviderOverride ?? true;
  const maxJobs = options.maxJobs ?? 200;

  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://localhost");
      if (request.method === "GET" && url.pathname === "/") {
        const contents = await readFile(resolve(webRoot, "index.html"));
        response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        response.end(contents);
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/history") {
        json(response, 200, await history(resultsDirectory));
        return;
      }
      if (request.method === "GET" && url.pathname === "/api/config") {
        json(response, 200, { defaultProvider, allowProviderOverride });
        return;
      }
      const resultMatch = url.pathname.match(
        /^\/api\/results\/([0-9a-f-]+)(?:\/(raw))?$/i,
      );
      if (request.method === "GET" && resultMatch?.[1]) {
        const stored = await readStoredResult(resultsDirectory, resultMatch[1]);
        if (resultMatch[2] === "raw") {
          response.writeHead(200, {
            "content-type": "application/json; charset=utf-8",
            "content-disposition": `attachment; filename="flightfinder-${resultMatch[1]}.json"`,
            "x-content-type-options": "nosniff",
            "referrer-policy": "no-referrer",
          });
          response.end(stored.contents);
          return;
        }
        json(response, 200, allResultsOutput(stored.output));
        return;
      }
      if (request.method === "POST" && url.pathname === "/api/jobs") {
        const body = objectBody(await requestBody(request));
        const text = typeof body.text === "string" ? body.text.trim() : "";
        if (!text) {
          json(response, 400, { error: "text is required" });
          return;
        }
        const requestedProvider =
          allowProviderOverride &&
          (body.providerName === "fixture" || body.providerName === "live")
            ? body.providerName
            : defaultProvider;
        const intent = parseFreeTextQuery(text);
        const clarification = nextClarification(intent);
        const now = new Date().toISOString();
        const job: SearchJob = {
          id: randomUUID(),
          providerName: requestedProvider,
          status: clarification ? "clarifying" : "ready",
          intent,
          clarification,
          request: clarification ? null : requestFromIntent(intent),
          result: null,
          error: null,
          messages: [
            { role: "user", text },
            ...(clarification
              ? [{ role: "assistant" as const, text: clarification.question }]
              : [{ role: "assistant" as const, text: "I have enough information to search." }]),
          ],
          createdAt: now,
          updatedAt: now,
        };
        if (jobs.size >= maxJobs) {
          const evictable = [...jobs].find(
            ([, candidate]) =>
              candidate.status === "completed" || candidate.status === "failed",
          );
          if (evictable) {
            jobs.delete(evictable[0]);
          } else {
            json(response, 503, {
              error: "Too many active search jobs; try again after one completes",
            });
            return;
          }
        }
        jobs.set(job.id, job);
        json(response, 201, publicJob(job));
        return;
      }

      const jobMatch = url.pathname.match(/^\/api\/jobs\/([a-f0-9-]+)(?:\/(answer|confirm))?$/i);
      if (jobMatch?.[1]) {
        const job = jobs.get(jobMatch[1]);
        if (!job) {
          json(response, 404, { error: "Search job not found" });
          return;
        }
        const action = jobMatch[2];
        if (request.method === "GET" && !action) {
          json(response, 200, publicJob(job));
          return;
        }
        if (request.method === "POST" && action === "answer") {
          const body = objectBody(await requestBody(request));
          const answer = typeof body.answer === "string" ? body.answer.trim() : "";
          if (!answer) {
            json(response, 400, { error: "answer is required" });
            return;
          }
          if (job.status !== "clarifying" || !job.clarification) {
            json(response, 409, { error: "This job is not awaiting clarification" });
            return;
          }
          try {
            job.intent = applyClarification(job.intent, job.clarification.field, answer);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            json(response, 422, { error: message, job: publicJob(job) });
            return;
          }
          job.messages.push({ role: "user", text: answer });
          job.clarification = nextClarification(job.intent);
          if (job.clarification) {
            job.messages.push({ role: "assistant", text: job.clarification.question });
          } else {
            job.request = requestFromIntent(job.intent);
            job.status = "ready";
            job.messages.push({
              role: "assistant",
              text: "The request is complete. Review it and start the search.",
            });
          }
          job.updatedAt = new Date().toISOString();
          json(response, 200, publicJob(job));
          return;
        }
        if (request.method === "POST" && action === "confirm") {
          if (job.status !== "ready" || !job.request) {
            json(response, 409, { error: "This job is not ready to run" });
            return;
          }
          job.status = "running";
          job.updatedAt = new Date().toISOString();
          job.messages.push({
            role: "assistant",
            text: "Search started. Large flexible searches can take several minutes.",
          });
          void executeSearch(job.request, {
            providerName: job.providerName,
            databasePath,
            resultsDirectory,
          })
            .then(({ compact }) => {
              job.status = "completed";
              job.result = {
                ...compact,
                fullResultsFile: `/api/results/${compact.runId}`,
              };
              job.updatedAt = new Date().toISOString();
              job.messages.push({
                role: "assistant",
                text: `Search complete with ${compact.candidateCount} candidates.`,
              });
            })
            .catch((error: unknown) => {
              job.status = "failed";
              job.error = error instanceof Error ? error.message : String(error);
              job.updatedAt = new Date().toISOString();
              job.messages.push({ role: "assistant", text: `Search failed: ${job.error}` });
            });
          json(response, 202, publicJob(job));
          return;
        }
      }

      json(response, 404, { error: "Not found" });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      json(response, error instanceof HttpError ? error.status : 500, { error: message });
    }
  });
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (import.meta.url === invokedPath) {
  const port = Number.parseInt(process.env.PORT ?? "3030", 10);
  const host = process.env.HOST ?? "127.0.0.1";
  const configuredProvider = process.env.FLIGHTFINDER_PROVIDER;
  const server = createFlightfinderServer({
    providerName: configuredProvider === "fixture" ? "fixture" : "live",
    allowProviderOverride: configuredProvider === undefined,
  });
  server.listen(port, host, () => {
    console.log(`Flightfinder web UI: http://${host}:${port}`);
  });
}
