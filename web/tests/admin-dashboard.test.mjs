// Unit tests for the administration dashboard's query parsing and completeness arithmetic. Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  completenessBand, completenessPct, parseDashboardQuery, share, summarizeCompleteness,
} from "../lib/admin/dashboard-rules.ts";

test("dashboard query: known values pass, everything else falls back to the defaults", () => {
  assert.deepEqual(parseDashboardQuery({ period: "90", status: "pending", type: "ngo", city: "tashkent", page: "3" }), {
    period: 90, orgStatus: "pending", orgType: "ngo", orgCity: "tashkent", orgPage: 3,
  });
  const defaults = { period: 30, orgStatus: null, orgType: null, orgCity: null, orgPage: 1 };
  assert.deepEqual(parseDashboardQuery({}), defaults);
  for (const bad of ["' OR 1=1--", "-1", "0", "a b", "a".repeat(500), "TASHKENT", "1.5", "1001"]) {
    assert.deepEqual(parseDashboardQuery({ period: bad, status: bad, type: bad, city: bad, page: bad }), defaults, bad.slice(0, 10));
  }
  assert.equal(parseDashboardQuery({ period: "31" }).period, 30, "only the offered periods");
  assert.deepEqual(parseDashboardQuery({ period: ["7", "90"], status: ["draft"], city: ["tashkent", "x"] }), defaults, "repeated parameters are ignored");
});

test("completeness percent is whole and clamped", () => {
  assert.equal(completenessPct(0, 8), 0);
  assert.equal(completenessPct(3, 8), 38);
  assert.equal(completenessPct(8, 8), 100);
  assert.equal(completenessPct(12, 8), 100);
  assert.equal(completenessPct(-1, 8), 0);
  assert.equal(completenessPct(3, 0), 0);
  assert.equal(completenessPct(Number.NaN, 5), 0);
});

test("completeness bands have edges at 25, 50 and 75 percent", () => {
  assert.deepEqual([0, 24, 25, 49, 50, 74, 75, 100].map(completenessBand), ["b0", "b0", "b25", "b25", "b50", "b50", "b75", "b75"]);
});

test("a completeness histogram becomes bands and an average", () => {
  const s = summarizeCompleteness([{ filled: 0, count: 2 }, { filled: 5, count: 1 }, { filled: 10, count: 1 }, { filled: 3, count: 0 }], 10);
  assert.deepEqual(s, { total: 4, average: 38, bands: { b0: 2, b25: 0, b50: 1, b75: 1 } });
  assert.deepEqual(summarizeCompleteness([], 10), { total: 0, average: 0, bands: { b0: 0, b25: 0, b50: 0, b75: 0 } });
});

test("share is a whole percent and zero for an empty total", () => {
  assert.equal(share(1, 3), 33);
  assert.equal(share(2, 3), 67);
  assert.equal(share(5, 0), 0);
});
