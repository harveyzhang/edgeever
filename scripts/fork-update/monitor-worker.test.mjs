import test from "node:test";
import assert from "node:assert/strict";
import worker from "./monitor-worker.mjs";

test("HTTP cannot trigger monitoring, send notifications or expose config", async () => {
  let writes = 0;
  const env = { WATCH_CONFIG: "private-config", STATE: {
    get: async () => JSON.stringify({ lastCheckAt: Date.now(), channels: { email: { incidents: {}, pending: [] }, feishu: { incidents: {}, pending: [] } } }),
    put: async () => { writes++; },
  } };
  for (const [path, method] of [["/", "GET"], ["/run", "POST"], ["/health", "POST"], ["/config", "GET"]]) {
    assert.equal((await worker.fetch(new Request(`https://monitor.example.com${path}`, { method }), env)).status, 404);
  }
  const response = await worker.fetch(new Request("https://monitor.example.com/health"), env);
  assert.equal(response.status, 200); assert.deepEqual(Object.keys(await response.json()), ["ok", "lastCheckAt"]);
  assert.equal(writes, 0);
});

test("unreadable KV makes monitor health fail closed", async () => {
  const response = await worker.fetch(new Request("https://monitor.example.com/health"), { STATE: { get: async () => { throw new Error("unavailable"); } } });
  assert.equal(response.status, 503);
});
