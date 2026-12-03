import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function validateOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Production verification requires an HTTPS origin without credentials, path or query");
  }
  return url.origin;
}

export async function waitForProduction({ origin, commit, attempts = 80, intervalMs = 15000, fetcher = fetch }) {
  origin = validateOrigin(origin);
  if (!/^[a-f0-9]{40}$/.test(commit ?? "")) throw new Error("Expected a full published commit SHA");
  const get = (path) => fetcher(`${origin}${path}`, {
    redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { "Cache-Control": "no-cache", "User-Agent": "EdgeEver-release-verification" },
  });
  for (let attempt = 0; attempt < attempts; attempt++) {
    let health;
    try {
      const response = await get("/api/health");
      if (response.ok) health = await response.json();
    } catch { /* Build propagation and temporary network errors may be retried. */ }
    if (health && [commit, commit.slice(0, 12)].includes(health.build)) {
      if (health.ok !== true || health.authMode !== "required" || health.runtime !== "cloudflare-workers"
          || health.storage?.database !== "d1" || health.storage?.resources !== "r2"
          || health.deployment?.method !== "cloudflare_workers_builds") {
        throw new Error("Published build violates a production invariant; inspect deployment before proceeding");
      }
      const openapi = await get("/api/openapi.json");
      if (!openapi.ok || !(await openapi.json()).ok) throw new Error("OpenAPI verification failed");
      const anonymous = await get("/api/v1/memos");
      if (anonymous.status !== 401) throw new Error("Anonymous note access was not rejected with HTTP 401");
      return health;
    }
    if (attempt + 1 < attempts) await new Promise((done) => setTimeout(done, intervalMs));
  }
  throw new Error("Timed out waiting for the published commit. Fork push is complete; production deployment is NOT verified. Check Cloudflare Builds connection, token and build logs.");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const health = await waitForProduction({
      origin: validateOrigin(process.env.EDGEEVER_PRODUCTION_URL), commit: process.env.PUBLISHED_COMMIT,
    });
    console.log(`Verified Cloudflare build ${health.build}; authentication required, D1/R2 and OpenAPI available`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      `\nProduction build verified: \`${health.build}\`. Migration: \`${health.migration}\`. Anonymous notes: HTTP 401. Authenticated business acceptance remains separate.\n`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
