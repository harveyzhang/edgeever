import { test } from "node:test";
import assert from "node:assert/strict";
import { validateOrigin, waitForProduction } from "./verify-production.mjs";

const commit = "a".repeat(40);
const healthy = { ok: true, build: commit.slice(0, 12), authMode: "required",
  runtime: "cloudflare-workers", migration: "0099", storage: { database: "d1", resources: "r2" },
  deployment: { trigger: "main_push", method: "cloudflare_workers_builds" } };
const response = (body, status = 200) => Response.json(body, { status });
const options = { origin: "https://notes.example.invalid", commit, attempts: 3, intervalMs: 0 };
function transport(health, overrides = {}) {
  let index = 0;
  return async (url) => {
    const path = new URL(url).pathname;
    if (path === "/api/health") return response(health[Math.min(index++, health.length - 1)]);
    if (path === "/api/openapi.json") return response({ ok: true, openapi: "3.1.0", paths: {} });
    return response({ ok: false }, overrides.notesStatus ?? 401);
  };
}
test("waits past the old deployment and returns only the published commit", async () => {
  const result = await waitForProduction({ ...options, fetcher: transport([{ ...healthy, build: "b".repeat(12) }, healthy]) });
  assert.equal(result.build, commit.slice(0, 12));
});
test("old deployment never counts as success", async () => {
  await assert.rejects(waitForProduction({ ...options, fetcher: transport([{ ...healthy, build: "b".repeat(12) }]) }), /Timed out/);
});
test("matching commit still fails on authentication, storage or provenance regression", async () => {
  for (const change of [{ authMode: "optional" }, { storage: { database: "sqlite", resources: "r2" } }, { deployment: { method: "local_cli" } }]) {
    await assert.rejects(waitForProduction({ ...options, fetcher: transport([{ ...healthy, ...change }]) }), /invariant/);
  }
  await assert.rejects(waitForProduction({ ...options, fetcher: transport([healthy], { notesStatus: 200 }) }), /Anonymous/);
});
test("rejects unsafe or ambiguous public verification targets", () => {
  for (const url of ["http://example.com", "https://user:secret@example.com", "https://example.com/private", "https://example.com/?token=x", ""]) {
    assert.throws(() => validateOrigin(url));
  }
  assert.equal(validateOrigin("https://notes.example.invalid/"), "https://notes.example.invalid");
});
