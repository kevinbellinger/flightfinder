# Flightfinder

Flightfinder searches combinations of origin airports, destination airports, dates, and
cabin classes, then ranks the returned itineraries by verified monetary cost and user-defined
inconvenience costs.

It provides:

- exact-date and flexible-date round-trip searches;
- multiple origins, destinations, and cabin classes;
- bounded adaptive date discovery;
- itinerary normalization and deduplication;
- booking-option price resolution for top candidates;
- monetary and generalized-cost rankings;
- Pareto alternatives;
- SQLite price observations and cautious good-value signals;
- explicit search coverage, errors, freshness, and unknown costs.

The live provider uses [`punitarani/fli`](https://github.com/punitarani/fli) through a local
Python bridge. It calls an undocumented Google Flights backend and can break without notice.
It is suitable for personal prototyping, not an assumed production SLA or licensed fare feed.

## Requirements

- Node.js 22.13 or newer;
- Python 3.9 or newer to install `uv`; `uv` installs the required Python 3.10+ runtime;
- internet access for live searches.

## Setup

```bash
npm install
npm run setup:python
npm run build
```

The Python provider is pinned to a tested `fli` commit because its advertised `0.10.0`
release is not currently available from PyPI.

## End-to-end test

Run the deterministic provider first:

```bash
npm test
npm run search:fixture
```

The search result is JSON on standard output. SQLite history is stored in
`.flightfinder/history.sqlite`. The default output is concise and presents the fare first,
followed by the generalized cost. Complete candidate data is automatically written to
`.flightfinder/results/<run-id>.json`.

Run a live Google Flights search:

```bash
npm run search:live
```

Print the complete candidate set instead of the concise fare-first view:

```bash
npm run dev -- search examples/search.json --provider live --full
```

The included flexible example can make several live requests. For a smaller first live test:

```bash
npm run dev -- search examples/search-exact.json --provider live
```

Use a custom database location when required:

```bash
npm run dev -- search request.json --provider live --db ./prices.sqlite
```

Generate a request template:

```bash
npm run dev -- example my-search.json
```

## Free-text queries

Start an interactive search from natural language:

```bash
npm run query -- \
  "cheapest first class return flight to a major Australian airport in March 2027, departing from a major European airport"
```

Flightfinder extracts airports or regions, month/date window, and cabin. It asks one
clarification at a time for required information that is missing, such as trip length,
then prints the interpreted JSON request and asks for confirmation before making live calls.

Supported local interpretation includes:

- explicit three-character airport codes or common city names;
- comma-separated cities such as `Bangkok, Singapore and Kuala Lumpur`;
- `major European airports`, `major Australian airports`, `major SE Asian destinations`,
  `Asian capitals`, `Middle East`, `North America`, `South America`, `Africa`,
  `Central America`, `Caribbean`, `Nordics`, and similar regional phrases;
- month/year or explicit ISO date ranges;
- `early`, `mid`, and `late` month qualifiers (for example `mid-March 2027`);
- natural ranges and dates such as `10-20 March 2027`, `around 15 March 2027`,
  `first week of March`, and `second half of April`;
- week-based stays, passenger counts, nonstop requests, and maximum-stop phrases;
- common airline/alliance filters such as `on Oneworld`, `with Qatar Airways`,
  `avoid Emirates`, and `without Star Alliance`;
- Economy, Premium Economy, Business, and First;
- fixed or ranged trip lengths in nights.

Use `--yes` to skip the final confirmation; missing required fields are still asked interactively:

```bash
npm run query -- "business return from OSL to SYD in March 2027 for 14 nights" --yes
```

## Local web interface

Start the browser UI:

```bash
npm run web
```

Open [http://127.0.0.1:3030](http://127.0.0.1:3030). Use the numeric loopback
address shown here rather than `localhost`, which may resolve to another local service.
The interface supports:

- free-text trip requests;
- conversational clarification for missing details;
- interpreted-request review before live calls;
- background status while long searches run;
- fare-first result cards and booking links;
- airline, flight-number, schedule, connection, aircraft, and per-direction routing details;
- a filterable, sortable all-results view with persisted permalinks;
- post-search alliance, airline-only, and multi-airline exclusion filters;
- recent persisted result history;
- an optional raw JSON download for debugging.

Use deterministic demo fares while testing the workflow:

```bash
npm run web:fixture
```

Fixture mode is enforced by the server and disables provider switching in the browser.

Google Flights deep links are rewritten to retain the requested cabin. If a premium-cabin
link cannot be validated, Flightfinder suppresses it rather than opening an Economy search.
Mixed-cabin results remain clearly labeled because the discovery provider does not expose
the cabin flown on each individual segment.

## Request shape

Two date modes are supported.

Exact date pairs:

```json
{
  "origins": ["OSL", "GOT"],
  "destinations": ["LHR", "CDG"],
  "trip": {
    "type": "round_trip",
    "dates": {
      "mode": "exact",
      "pairs": [
        {"departure": "2027-03-10", "return": "2027-03-15"}
      ]
    }
  },
  "cabins": ["ECONOMY", "BUSINESS"]
}
```

Flexible dates:

```json
{
  "trip": {
    "type": "round_trip",
    "dates": {
      "mode": "flexible",
      "departure_window": {"start": "2027-02-15", "end": "2027-02-22"},
      "stay_nights": {"min": 10, "max": 14, "step": 2}
    }
  }
}
```

See [`examples/search.json`](examples/search.json) for constraints, passenger counts,
point of sale, currency, airport costs, inconvenience costs, and search budgets.

Airlines and alliances can be included or excluded:

```json
{
  "airlines": {
    "include": ["QF", "BA"],
    "exclude": ["EK"]
  },
  "alliances": {
    "include": ["ONEWORLD"],
    "exclude": ["SKYTEAM"]
  }
}
```

Airlines use two-character IATA codes. Alliance values are `ONEWORLD`, `SKYTEAM`, and
`STAR_ALLIANCE`. A value cannot appear in both the include and exclude list.

Google may return an itinerary containing more than one cabin even when searching for a
specific cabin. Flightfinder exposes this as `mixedCabin`. Control acceptance with:

```json
{
  "constraints": {
    "allow_mixed_cabin": false
  }
}
```

This detects and filters provider-returned mixed-cabin fares. It does not construct arbitrary
per-leg combinations such as Business outbound and First return.

## Reading results

- `cheapestFare` is the lowest provider fare, with `displayed` or `resolved` status.
- `cheapestVerifiedFare` only uses booking-option-resolved fares and can be `null`.
- `bestGeneralizedCost` is secondary: it adds airport costs, value of time, stop penalties,
  and self-transfer penalties.
- `paretoFrontier` retains non-dominated price/duration/convenience options.
- `valueSignal` is initially based on current-search peers with low confidence. Historical
  confidence requires repeated searches in the same comparable market cohort.
- `coverage` distinguishes planned, completed, failed, and theoretical search tasks. A
  budget-limited result is not represented as a global optimum.

Displayed fares can disappear before booking. Baggage and seat fees remain explicitly
unknown unless a provider resolves them. A `strong_anomaly` is not proof of an airline
pricing error.

Set `FLIGHTFINDER_RPC_TIMEOUT_MS` to change the 120-second timeout applied to each Python
provider bridge call.
