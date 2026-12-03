# Controlled Fork deployment

Scheduled runs verify the latest stable candidate without publishing. A manual
`publish=true` run requires a stable `release_tag` and its full `approved_commit`.
Repository identity, immutable migrations, the candidate tree and unchanged Fork
base are checked before a normal fast-forward push.

Before enabling publication:

1. Connect the existing Worker to this Fork's `main` using Workers Builds.
   Disable preview builds. Reuse the existing runtime authentication Secret,
   D1 and R2 bindings and the dedicated build token.
2. Use `EDGE_EVER_DEPLOYMENT_TRIGGER=main_push EDGE_EVER_DEPLOYMENT_METHOD=cloudflare_workers_builds bun run build:cloudflare`
   as the build command and `bun run deploy:cloudflare-builds` as the deploy command.
3. Set repository variable `EDGEEVER_PRODUCTION_URL` to the HTTPS service origin.
   Set `EDGEEVER_CF_BUILDS_READY=true` only after checking the connection and build
   configuration. Missing readiness blocks promotion before any push.
4. Take a current data backup, review the exact version and approve a manual run.
   Even an unchanged product tree gets a new publication commit so it can request
   a build. Do not use GitHub's Sync fork button to bypass the gate.

The production job uses trusted baseline code, no Cloudflare credentials, and
waits for the exact published build. It checks authentication, D1/R2, OpenAPI and
anonymous note rejection. A timeout or failed invariant fails the run; a successful
push alone is never reported as deployed. Authenticated note/attachment acceptance
and backup restoration remain separate checks.

If deployment fails, inspect Cloudflare Builds and the production job before
retrying. Keep the prior Worker version and matching data backup. A code rollback
does not undo database migrations; do not automatically roll back migrations.
Rotate the build token before its expiry. The service continues running without
the local computer, but an expired token prevents future deployments.

Tests: `node --test scripts/fork-update/publication.test.mjs scripts/fork-update/verify-production.test.mjs`.

The Fork intentionally retains trusted workflows. New upstream tests that assert
exact official workflow text may require review when product code changes. Do not
disable failed checks or equate such failures with a production incident.
