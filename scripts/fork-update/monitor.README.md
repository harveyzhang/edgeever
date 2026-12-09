# Independent update monitoring

Deploy `monitor-worker.mjs` as a **separate Cloudflare Worker** with dedicated KV.
It never uses note D1/R2, deployment tokens, GitHub tokens, local CLI sessions or
local schedulers. Its source stays under the protected `scripts/fork-update` path.

| Condition | Threshold |
|---|---|
| Disabled workflow / latest completed main run failed | Two observations |
| No main run / no actual schedule event | 4 hours, two observations |
| Running or queued update | 2 hours, two observations |
| Stable v2 release absent from Fork main | 6 hours, two observations |
| Production differs from exact main SHA | 45 minutes after first mismatch, two observations |
| Production health/auth/storage or anonymous HTTP 401 invariant | Immediate |
| Unreachable/malformed API | Two observations; previous incidents stay open |
| Registered credential expiry | 14/7/3/1 days and expired, once per stage |

Manual runs do not reset the schedule clock. `activatedAt` gives initial 4-hour
grace; do not advance it on routine redeploys. An in-progress retry does not hide
the latest completed failure. Expiry is operator-maintained metadata, **not live
credential validation or renewal**. Update it after rotation; mark verified only
after checking account metadata.

Email and Feishu maintain independent pending/acknowledged state. One channel's
failure does not resend the other's acknowledged alert. Send recovery only where
an alert was delivered. Rejected deliveries retry next cron. Feishu HTTP 200 with
a business error is failure. KV eventual consistency or a crash after sending
but before acknowledgement can produce duplicates; this is not exactly-once.

## Activation and verification

1. Copy `monitor.example.json` to private operational configuration. Replace all
   placeholders. Create dedicated `STATE` KV; never bind the primary D1/R2.
   Do not commit account IDs, addresses, production URLs, expiry dates or secrets.
2. Configure Cloudflare Email Sending on a dedicated alert subdomain. Review DNS
   changes before activation and retain existing mail routing. Verify the owner's
   destination; restrict `EMAIL` to that recipient and the configured sender.
   Verified-recipient sending does not require Workers Paid. Check the actual
   account before accepting any billing change.
3. Use a signed custom bot in an owner-only Feishu notification group. The owner
   enters `FEISHU_WEBHOOK` and `FEISHU_SIGNING_SECRET` as encrypted Worker secrets.
   Do not export a broad local app credential. Never put secrets in config, Git,
   shell arguments or logs.
4. Set `WATCH_CONFIG` as a JSON string. Set a unique non-secret
   `testNotificationId` for initial delivery. Upload the Worker through the
   authenticated provider dashboard or an already-authorized deployment path.
   Keep cron off until KV and both notification transports are ready.
5. Configure `11,26,41,56 * * * *`. Observe a real scheduled event and test alerts
   in **both inboxes**. Remove the test ID; verify recovery and no duplicate on the
   next tick. Record times and acknowledgements. Provider acceptance does not
   alone prove inbox arrival or reading.

`GET /health` exposes only `ok` and `lastCheckAt`; stale checks (45 minutes), active
incidents and failed/pending delivery return 503. HTTP cannot trigger email or
checks. An external uptime service may monitor this endpoint. Without that,
Cloudflare-wide outages can affect the app and watchdog without an alert. No
finite monitor chain provides an absolute guarantee. Anonymous GitHub rate limits
are unavailable probes, never update success. Each check makes at most eight read
requests. The watchdog does not bypass gates or roll back databases.

Stop by removing only this Worker's cron. Keep KV across code changes to retain
dedupe state. Do not delete it during routine cleanup. Rotate exposed bot secrets
through their owner. Source-only upload is not live monitoring.

```sh
node --test scripts/fork-update/monitor.test.mjs scripts/fork-update/monitor-notify.test.mjs scripts/fork-update/monitor-worker.test.mjs
```

Tests cover schedule staleness masked by manual success, grace windows, partial
outages, expiry, two-channel retries, recovery, HMAC, business errors, recipient
restriction and read-only HTTP. They do not establish live cron or delivery.

Sources: [Cron](https://developers.cloudflare.com/workers/configuration/cron-triggers/),
[Email API](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/),
[GitHub runs](https://docs.github.com/en/rest/actions/workflow-runs),
[Feishu custom bots](https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot).
