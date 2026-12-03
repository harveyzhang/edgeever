import { test } from "node:test";
import assert from "node:assert/strict";
import { publicationPlan, validateRecordedTarget } from "./policy.mjs";

const candidate = { event: "schedule", mode: "auto", enabled: "true", changed: true };
test("scheduled stable candidates publish without per-version approval", () => {
  assert.deepEqual(publicationPlan(candidate), { mode: "auto", publish: true, verify: true, reason: "new_candidate" });
});
test("Run workflow defaults to the same automatic policy", () => {
  assert.equal(publicationPlan({ ...candidate, event: "workflow_dispatch", mode: "" }).publish, true);
});
test("pause switch and check mode never publish", () => {
  for (const enabled of [undefined, "", "false", "TRUE"]) {
    assert.equal(publicationPlan({ ...candidate, enabled }).publish, false);
  }
  assert.deepEqual(publicationPlan({ ...candidate, event: "workflow_dispatch", mode: "check" }),
    { mode: "check", publish: false, verify: true, reason: "check_only" });
});
test("unchanged candidates do not repeatedly consume builds or create commits", () => {
  assert.deepEqual(publicationPlan({ ...candidate, changed: false }),
    { mode: "auto", publish: false, verify: false, reason: "already_current" });
});
test("explicit manual publication can rebuild an unchanged version", () => {
  assert.deepEqual(publicationPlan({ ...candidate, event: "workflow_dispatch", mode: "manual", changed: false }),
    { mode: "manual", publish: true, verify: true, reason: "manual_release" });
});
test("only schedule and workflow_dispatch can request publication", () => {
  for (const event of ["push", "pull_request", "workflow_run", ""]) {
    assert.throws(() => publicationPlan({ ...candidate, event }), /event/);
  }
  assert.throws(() => publicationPlan({ ...candidate, mode: "manual" }), /Scheduled/);
  assert.throws(() => publicationPlan({ ...candidate, mode: "invalid" }), /mode/);
});
test("a repointed tag for the deployed version cannot auto-replace it", () => {
  const values = { headVersion: "2.38.0", targetVersion: "2.38.0", recorded: "a".repeat(40), target: "b".repeat(40) };
  assert.throws(() => validateRecordedTarget(values), /moved/);
  assert.doesNotThrow(() => validateRecordedTarget({ ...values, target: values.recorded }));
  assert.doesNotThrow(() => validateRecordedTarget({ ...values, targetVersion: "2.39.0" }));
});
