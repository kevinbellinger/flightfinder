import assert from "node:assert/strict";
import { test } from "node:test";
import { airlineAlliance, itineraryAlliance } from "../src/alliances.js";

test("classifies alliance members and strict multi-airline itineraries", () => {
  assert.equal(airlineAlliance("BA"), "ONEWORLD");
  assert.equal(airlineAlliance("SK"), "SKYTEAM");
  assert.equal(airlineAlliance("LH"), "STAR_ALLIANCE");
  assert.equal(airlineAlliance("EK"), null);
  assert.equal(itineraryAlliance(["BA", "QR"]), "ONEWORLD");
  assert.equal(itineraryAlliance(["BA", "EK"]), null);
  assert.equal(itineraryAlliance(["BA", "LH"]), null);
});
