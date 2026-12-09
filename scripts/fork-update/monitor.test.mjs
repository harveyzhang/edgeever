import test from "node:test";
import assert from "node:assert/strict";
import { inspectSnapshot, transition, runMonitor, collectSnapshot, readConfig, monitorHealth } from "./monitor.mjs";

const now = Date.parse("2026-04-20T12:00:00Z");
const iso = (hours = 0) => new Date(now - hours * 3600000).toISOString();
const sha = "a".repeat(40);
const config = {
  repo: "example/deployment", upstream: "example/upstream", origin: "https://notes.example.com",
  workflow: "sync-edgeever-upstream.yml", activatedAt: iso(24),
  tokenExpiresAt: new Date(now + 30 * 86400000).toISOString(), tokenExpiryVerified: false,
  emailFrom: "monitor@example.com", emailTo: "owner@example.com",
};
function snapshot() {
  const run = { id: 10, head_branch: "main", event: "schedule", created_at: iso(.5), status: "completed", conclusion: "success" };
  return {
    workflow: { state: "active" }, runs: { workflow_runs: [run] }, schedule: { workflow_runs: [run] },
    head: { sha }, version: { version: "2.9.0" },
    release: { tag_name: "v2.9.0", published_at: iso(48), draft: false, prerelease: false },
    health: { ok: true, build: sha.slice(0, 12), authMode: "required", runtime: "cloudflare-workers", storage: { database: "d1", resources: "r2" } },
    anonymous: { status: 401 },
  };
}
const issues = (value) => Object.values(value).flatMap(group => group.issues);
const has = (value, id) => issues(value).some(issue => issue.id === id);

test("healthy main, schedule and deployment produce no incidents", () => {
  assert.equal(Object.keys(inspectSnapshot(snapshot(), config, now)).length, 7);
  assert.deepEqual(issues(inspectSnapshot(snapshot(), config, now)), []);
});
test("manual success cannot hide a stale schedule; startup has bounded grace", () => {
  const s = snapshot();
  s.runs.workflow_runs[0] = { ...s.runs.workflow_runs[0], event: "workflow_dispatch", created_at: iso(.1) };
  s.schedule.workflow_runs[0] = { ...s.schedule.workflow_runs[0], created_at: iso(5) };
  assert.ok(has(inspectSnapshot(s, config, now), "schedule_stale"));
  assert.ok(!has(inspectSnapshot(s, { ...config, activatedAt: iso(1) }, now), "schedule_stale"));
});
test("disabled workflow and failed/stalled main runs are identified", () => {
  const s = snapshot(); s.workflow.state = "disabled_inactivity";
  s.runs.workflow_runs[0].conclusion = "failure";
  let result = inspectSnapshot(s, config, now);
  assert.ok(has(result, "workflow_disabled")); assert.ok(has(result, "update_failed"));
  s.runs.workflow_runs[0] = { ...s.runs.workflow_runs[0], status: "queued", conclusion: null, created_at: iso(3) };
  result = inspectSnapshot(s, config, now);
  assert.ok(has(result, "update_stalled"));
});
test("a new in-progress run does not erase the preceding completed failure", () => {
  const s = snapshot(); s.runs.workflow_runs[0].conclusion = "failure";
  s.runs.workflow_runs.unshift({ id: 11, head_branch: "main", event: "workflow_dispatch", created_at: iso(.1), status: "in_progress", conclusion: null });
  assert.ok(has(inspectSnapshot(s, config, now), "update_failed"));
});
test("release lag is bounded; newer prereleases/major versions do not cause false alerts", () => {
  const s = snapshot(); s.release.tag_name = "v2.10.0";
  assert.ok(has(inspectSnapshot(s, config, now), "release_lag"));
  s.release.published_at = iso(1); assert.ok(!has(inspectSnapshot(s, config, now), "release_lag"));
  s.release.published_at = iso(48); s.release.prerelease = true;
  assert.ok(!has(inspectSnapshot(s, config, now), "release_lag"));
});
test("runtime/auth invariants and exact build are checked independently", () => {
  const s = snapshot(); s.health.build = "b".repeat(12); s.anonymous.status = 200;
  const result = inspectSnapshot(s, config, now);
  assert.ok(has(result, "build_mismatch")); assert.ok(has(result, "anonymous_access"));
  assert.equal(issues(result).find(i => i.id === "build_mismatch").graceMs, 45 * 60000);
});
test("unreachable probes never look healthy; expiry is operator metadata", () => {
  const s = snapshot(); s.runs = { error: "HTTP 403" };
  assert.equal(inspectSnapshot(s, config, now).runs.known, false);
  for (const [days, stage] of [[13, 14], [6, 7], [2, 3], [.5, 1], [-1, 0]]) {
    const c = { ...config, tokenExpiresAt: new Date(now + days * 86400000).toISOString() };
    assert.ok(has(inspectSnapshot(s, c, now), `credential_expiry_${stage}`));
  }
  assert.ok(has(inspectSnapshot(s, { ...config, tokenExpiresAt: null }, now), "credential_expiry_unknown"));
});
test("transients need two samples; alerts dedupe and recover once", () => {
  const bad = { runs: { known: true, issues: [{ id: "update_failed", message: "Failed" }] } };
  let state = transition({}, bad, now); assert.equal(state.events.length, 0);
  state = transition(state, bad, now + 900000); assert.equal(state.events[0].type, "alert");
  state.incidents.update_failed.notified = true;
  state = transition(state, bad, now + 1800000); assert.equal(state.events.length, 0);
  state = transition(state, { runs: { known: true, issues: [] } }, now + 2700000);
  assert.equal(state.events[0].type, "recovery");
  state = transition(state, { runs: { known: true, issues: [] } }, now + 3600000);
  assert.equal(state.events.length, 0);
});
test("unknown observation preserves delivered failure until positive recovery", () => {
  const previous = { incidents: { update_failed: { id: "update_failed", group: "runs", message: "Failed", firstSeen: now, count: 2, notified: true } } };
  const state = transition(previous, { runs: { known: false, issues: [{ id: "runs_unavailable", message: "Unavailable" }] } }, now + 900000);
  assert.equal(state.incidents.update_failed.notified, true);
  assert.equal(state.events.length, 0);
});
test("build mismatch waits through propagation; severity escalation is a new alert", () => {
  const observations = { deployment: { known: true, issues: [{ id: "build_mismatch", message: "Mismatch", graceMs: 2700000 }] } };
  let state = transition({}, observations, now);
  state = transition(state, observations, now + 900000); assert.equal(state.events.length, 0);
  state = transition(state, observations, now + 2700000); assert.equal(state.events.length, 1);
  const expiry = { credential: { known: true, issues: [{ id: "credential_expiry_7", message: "7 days" }] } };
  state = transition({}, expiry, now); state = transition(state, expiry, now + 900000); state.incidents.credential_expiry_7.notified = true;
  const escalated = transition(state, { credential: { known: true, issues: [{ id: "credential_expiry_3", message: "3 days" }] } }, now + 1800000);
  assert.ok(!escalated.events.some(e => e.type === "recovery"));
});

function memoryStore(initial = null) {
  return { value: initial, async get() { return this.value === null ? null : JSON.stringify(this.value); }, async put(_, value) { this.value = JSON.parse(value); } };
}
test("failed delivery is persisted and retried, never marked sent", async () => {
  const s = snapshot(); s.workflow.state = "disabled_manually";
  const state = memoryStore(); const env = { WATCH_CONFIG: JSON.stringify(config), STATE: state };
  const collect = async () => s; let sends = 0;
  const notify = async () => { sends++; throw new Error("mail rejected"); };
  await runMonitor(env, { now, collect, notify });
  await assert.rejects(runMonitor(env, { now: now + 900000, collect, notify }), /delivery/i);
  assert.equal(sends, 1); assert.equal(state.value.channels.default.incidents.workflow_disabled.notified, false);
  await runMonitor(env, { now: now + 1800000, collect, notify: async () => { sends++; } });
  assert.equal(sends, 2); assert.equal(state.value.channels.default.incidents.workflow_disabled.notified, true);
  await runMonitor(env, { now: now + 2700000, collect, notify: async () => { sends++; } });
  assert.equal(sends, 2);
});
test("failed recovery delivery remains pending across a clean observation", async () => {
  const state = memoryStore({ channels: { default: { incidents: { workflow_disabled: { id: "workflow_disabled", group: "workflow", message: "Disabled", firstSeen: now - 1000000, count: 2, notified: true } } } } });
  const env = { WATCH_CONFIG: JSON.stringify(config), STATE: state };
  await assert.rejects(runMonitor(env, { now, collect: async () => snapshot(), notify: async () => { throw new Error("fail"); } }), /delivery/i);
  let events;
  await runMonitor(env, { now: now + 900000, collect: async () => snapshot(), notify: async value => { events = value; } });
  assert.equal(events[0].type, "recovery");
});
test("collector sends no credentials, rejects redirects and captures partial failures", async () => {
  const calls = [];
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    assert.equal(options.redirect, "error"); assert.equal(options.headers.Authorization, undefined);
    if (url.includes("/commits/main")) return Response.json({ sha });
    if (url.endsWith("/api/v1/memos")) return new Response(null, { status: 401 });
    return Response.json({}, { status: url.includes("/actions/") ? 403 : 200 });
  };
  const s = await collectSnapshot(config, fetcher);
  assert.ok(s.workflow.error); assert.equal(s.anonymous.status, 401);
  assert.equal(calls.length, 8);
});
test("config rejects credentials, invalid repo, invalid times and header injection", () => {
  assert.equal(readConfig({ WATCH_CONFIG: JSON.stringify(config) }).repo, config.repo);
  for (const patch of [{ repo: "../private" }, { origin: "https://u:p@example.com" }, { activatedAt: "bad" }, { tokenExpiresAt: "bad" }, { emailTo: "x@example.com\r\nBcc: other@example.com" }]) {
    assert.throws(() => readConfig({ WATCH_CONFIG: JSON.stringify({ ...config, ...patch }) }));
  }
});
test("health fails when monitor is stale or delivery failed, without exposing incident detail", async () => {
  const s = { lastCheckAt: now, channels: { email: { incidents: {}, pending: [] } } };
  assert.equal(monitorHealth(s, now).status, 200);
  assert.equal(monitorHealth(s, now + 3600000).status, 503);
  assert.equal(monitorHealth({ ...s, channels: { email: { deliveryFailed: true } } }, now).status, 503);
  const text = await monitorHealth({ ...s, channels: { email: { incidents: { secret_example: {} } } } }, now).text();
  assert.ok(!text.includes("secret_example"));
});

test("independent channels retry only the failed delivery and recover only delivered alerts", async () => {
  const s = snapshot(); s.workflow.state = "disabled_manually";
  const state = memoryStore(); const env = { WATCH_CONFIG: JSON.stringify(config), STATE: state };
  const calls = { email: [], feishu: [] }; let feishuFails = true;
  const notify = {
    email: async events => { calls.email.push(events); },
    feishu: async events => { if (feishuFails) throw new Error("offline"); calls.feishu.push(events); },
  };
  const collect = async () => s;
  await runMonitor(env, { now, collect, notify });
  await assert.rejects(runMonitor(env, { now: now + 900000, collect, notify }), /delivery/i);
  assert.equal(calls.email.length, 1); assert.equal(calls.feishu.length, 0);
  feishuFails = false;
  await runMonitor(env, { now: now + 1800000, collect, notify });
  assert.equal(calls.email.length, 1); assert.equal(calls.feishu.length, 1);
  s.workflow.state = "active";
  await runMonitor(env, { now: now + 2700000, collect, notify });
  assert.equal(calls.email[1][0].type, "recovery"); assert.equal(calls.feishu[1][0].type, "recovery");
});
