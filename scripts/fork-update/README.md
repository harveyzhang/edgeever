# Automatic verified Fork deployment

Independent failure, missed-schedule and credential-expiry monitoring:
[deployment and verification](monitor.README.md). Configure it separately;
the update workflow does not activate the monitor or deliver notifications itself.

Every hour, the scheduled workflow discovers the latest official stable v2
release, fixes its exact upstream commit and prepares a candidate with the trusted
Fork updater. With `EDGEEVER_AUTO_UPDATE_ENABLED=true`, both verification jobs must
succeed before the candidate is pushed to `main` and Cloudflare builds it. No
per-release approval is required. Unchanged candidates create no commit or build.
GitHub schedules may be delayed or dropped, and inactive public Fork schedules
may be paused. Hourly retries and the unchanged-candidate check limit the impact
of one missed run; this is not an independent scheduler or an availability SLA.
Use the workflow run history to distinguish scheduling, verification and production
failures. A manual `auto` run uses the same gate, not a bypass.

## Setup and modes

1. Connect the existing Worker to this Fork's `main` using Workers Builds. Disable
   preview builds. Keep runtime authentication, D1/R2 bindings and the build token.
2. Build command: `EDGE_EVER_DEPLOYMENT_TRIGGER=main_push EDGE_EVER_DEPLOYMENT_METHOD=cloudflare_workers_builds bun run build:cloudflare`.
   Deploy command: `bun run deploy:cloudflare-builds`.
3. Set `EDGEEVER_PRODUCTION_URL` to the HTTPS service origin and, after verifying
   Builds configuration, set `EDGEEVER_CF_BUILDS_READY=true`.
4. Set `EDGEEVER_AUTO_UPDATE_ENABLED=true` once to enable automatic promotion.
   Set it to `false` to pause subsequent automatic promotions; checks still run
   for changed candidates. The switch affects new runs; queued/running jobs may
   retain the enabled snapshot. For an immediate stop, also cancel in-flight
   workflows before they push. Already submitted Cloudflare builds are separate.
   Keep independent data backups: this workflow does not export
   note/attachment backups automatically.

Run workflow modes:

- `auto` (default): discover latest stable; same policy as the schedule. Leave
  `release_tag` and `approved_commit` blank. Useful for immediate verification.
- `check`: verify only, never push. Optional `release_tag` selects a stable release.
  This is also the only mode allowed on a non-main development branch.
- `manual`: explicitly rebuild a stable target, including the same version;
  requires `release_tag` and the full `approved_commit`. This maintenance mode
  remains available while automatic promotion is paused.

Repository identity, published stable release, tag movement, version downgrade,
immutable existing migrations, exact candidate tree and unchanged Fork main are
checked. Candidate jobs have no write or Cloudflare deployment credentials; the
publishing job executes only trusted updater code and uses a normal push. The
updater, its tests and workflows cannot be replaced by the upstream candidate.

Failed tests block publication and retain the current production version. The
updater does not repair arbitrary upstream code or ignore checks to get a release
through. Upstream tests and helper scripts are synchronized with the selected release.
The executable `.github/workflows` directory and this trusted updater remain
frozen. `run-product-tests.mjs` supplies the selected release's workflows as
data fixtures for the complete upstream suite on a read-only test runner. It
changes no product code, tests or dependencies, propagates every failure, then
restores and verifies the exact candidate index and working tree. Candidate
lint, types and builds run without this fixture; trusted updater regressions run
separately. No upstream workflow is published, no test is skipped, and no token
with workflow-write scope is required. This separation prevents upstream
packaging assertions from testing stale Fork workflows. Do not use Sync fork to bypass checks.

Reviewed temporary repairs live in trusted `candidate-fixes.mjs`, pinned to the
full upstream commit and both source/result SHA-256 digests before entering the
verified candidate tree. Current repairs remove an unnecessary array copy in the
v2.38.0 plugin revocation loop and restore the desktop bridge and both timer globals
after the v2.47.0 LinkeDOM settings tests. The latter fixes cross-file environment
leakage without changing product code or dropping assertions. Other commits receive no repair and
unexpected source contents fail closed. Resolve, verify and publish reconstruct
the same repaired tree; all lint, type, build and test checks remain required.
This is not permission to auto-fix arbitrary upstream code. Future releases
without this exact commit naturally skip the temporary repair.

The production job waits for the exact published build and checks authentication,
D1/R2, OpenAPI and anonymous note rejection. Push success alone is not deployment
success. A deployment failure is reported; this workflow does not automatically
roll back database migrations. Keep the old Worker and matching data backup.
Authenticated business acceptance and backup restoration are separate checks.
Rotate the build token before expiry. GitHub and Cloudflare run this workflow
without the local computer being online.

Tests:

```sh
node --test scripts/fork-update/policy.test.mjs scripts/fork-update/publication.test.mjs scripts/fork-update/verify-production.test.mjs scripts/fork-update/candidate-fixes.test.mjs scripts/fork-update/product-tests.test.mjs
bun test scripts/fork-update/gate.test.mjs scripts/fork-update/prepare.test.mjs scripts/verify-upstream-target.test.mjs tests/deployment-entrypoints.test.ts scripts/docker-release.test.mjs
```
