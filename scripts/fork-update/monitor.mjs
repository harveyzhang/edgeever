const HOUR = 3600000;
const DAY = 24 * HOUR;
const STATE_KEY = "state";
const shaPattern = /^[a-f0-9]{40}$/;
const versionPattern = /^2\.\d+\.\d+$/;
const issue = (id, message, options = {}) => ({ id, message, ...options });

export function readConfig(env) {
  const c = JSON.parse(env.WATCH_CONFIG ?? "null");
  if (!c || typeof c !== "object") throw new Error("WATCH_CONFIG is required");
  for (const key of ["repo", "upstream"]) {
    if (!/^[a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+$/.test(c[key] ?? "")) throw new Error(`Invalid ${key}`);
  }
  const origin = new URL(c.origin);
  if (origin.protocol !== "https:" || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) throw new Error("Invalid origin");
  if (!/^[a-zA-Z0-9_.-]+\.ya?ml$/.test(c.workflow ?? "")) throw new Error("Invalid workflow");
  for (const key of ["activatedAt", "tokenExpiresAt"]) {
    if (key === "tokenExpiresAt" && c[key] == null) continue;
    if (typeof c[key] !== "string" || !/T.*(?:Z|[+-]\d\d:\d\d)$/.test(c[key]) || !Number.isFinite(Date.parse(c[key]))) throw new Error(`Invalid ${key}`);
  }
  for (const key of ["emailFrom", "emailTo"]) {
    if (!/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(c[key] ?? "")) throw new Error(`Invalid ${key}`);
  }
  if (c.testNotificationId !== undefined && !/^[a-zA-Z0-9_-]{1,48}$/.test(c.testNotificationId)) throw new Error("Invalid testNotificationId");
  return { ...c, origin: origin.origin };
}

// No API tokens, note bodies, cookies, redirects or error response bodies.
export async function collectSnapshot(c, fetcher = fetch) {
  const api = `https://api.github.com/repos/${c.repo}`;
  const workflow = `${api}/actions/workflows/${encodeURIComponent(c.workflow)}`;
  const request = async (url, statusOnly = false) => {
    try {
      const response = await fetcher(url, {
        redirect: "error", signal: AbortSignal.timeout(10000),
        headers: { Accept: "application/json", "User-Agent": "EdgeEver-update-monitor", "Cache-Control": "no-cache" },
      });
      if (statusOnly) { await response.body?.cancel(); return { status: response.status }; }
      if (!response.ok) { await response.body?.cancel(); return { error: `HTTP ${response.status}` }; }
      return await response.json();
    } catch { return { error: "Network or JSON response unavailable" }; }
  };
  const targets = {
    workflow, runs: `${workflow}/runs?branch=main&per_page=20&exclude_pull_requests=true`,
    schedule: `${workflow}/runs?branch=main&event=schedule&per_page=1&exclude_pull_requests=true`,
    head: `${api}/commits/main`, release: `https://api.github.com/repos/${c.upstream}/releases/latest`,
    health: `${c.origin}/api/health`, anonymous: `${c.origin}/api/v1/memos`,
  };
  const entries = await Promise.all(Object.entries(targets).map(async ([key, url]) => [key, await request(url, key === "anonymous")]));
  const result = Object.fromEntries(entries);
  result.version = shaPattern.test(result.head?.sha ?? "")
    ? await request(`https://raw.githubusercontent.com/${c.repo}/${result.head.sha}/package.json`)
    : { error: "Main commit unavailable" };
  return result;
}

export function inspectSnapshot(s, c, now) {
  const groups = {};
  const observe = (group, values, validate, check) => {
    if (values.some(value => !value || value.error) || !validate()) {
      groups[group] = { known: false, issues: [issue(`${group}_unavailable`, `${group}: observation unavailable; previous incidents remain open`)] };
    } else groups[group] = { known: true, issues: check() };
  };
  observe("workflow", [s.workflow], () => typeof s.workflow.state === "string", () =>
    s.workflow.state === "active" ? [] : [issue("workflow_disabled", "Updater workflow is disabled or inactive")]);
  observe("runs", [s.runs], () => Array.isArray(s.runs.workflow_runs)
    && s.runs.workflow_runs.every(run => Number.isFinite(Date.parse(run.created_at)) && typeof run.status === "string"), () => {
    const runs = s.runs.workflow_runs.filter(run => run.head_branch === "main").sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    const result = [];
    if (!runs.length || now - Date.parse(runs[0].created_at) > 4 * HOUR) result.push(issue("updater_stale", "No main updater run within 4 hours"));
    const completed = runs.find(run => run.status === "completed");
    if (completed && completed.conclusion !== "success") result.push(issue("update_failed", `Latest completed main updater run did not succeed (run ${Number(completed.id)})`));
    if (runs.some(run => run.status !== "completed" && now - Date.parse(run.created_at) > 2 * HOUR)) result.push(issue("update_stalled", "A main updater run has been queued or running for over 2 hours"));
    return result;
  });
  observe("schedule", [s.schedule], () => Array.isArray(s.schedule.workflow_runs)
    && s.schedule.workflow_runs.every(run => Number.isFinite(Date.parse(run.created_at))), () => {
    const dates = s.schedule.workflow_runs.filter(run => run.head_branch === "main" && run.event === "schedule").map(run => Date.parse(run.created_at));
    const last = Math.max(Date.parse(c.activatedAt), ...dates);
    return now - last > 4 * HOUR ? [issue("schedule_stale", "No actual scheduled main run within 4 hours; manual runs do not reset this check")] : [];
  });
  observe("deployment", [s.health, s.head], () => shaPattern.test(s.head.sha ?? "") && typeof s.health.ok === "boolean", () => {
    const result = [];
    if (s.health.ok !== true || s.health.authMode !== "required" || s.health.runtime !== "cloudflare-workers"
      || s.health.storage?.database !== "d1" || s.health.storage?.resources !== "r2") result.push(issue("production_invariant", "Production health, authentication or storage invariant failed", { immediate: true }));
    if (![s.head.sha, s.head.sha.slice(0, 12)].includes(s.health.build)) result.push(issue("build_mismatch", "Production build differs from Fork main for over 45 minutes", { graceMs: 45 * 60000 }));
    return result;
  });
  observe("anonymous", [s.anonymous], () => Number.isInteger(s.anonymous.status), () =>
    s.anonymous.status === 401 ? [] : [issue("anonymous_access", "Anonymous notes request did not return HTTP 401", { immediate: true })]);
  observe("release", [s.release, s.version], () => typeof s.release.tag_name === "string" && Number.isFinite(Date.parse(s.release.published_at))
    && versionPattern.test(s.version.version ?? ""), () => {
    const target = s.release.tag_name.replace(/^v/, "");
    if (s.release.draft !== false || s.release.prerelease !== false || !versionPattern.test(target)) return [];
    const a = target.split(".").map(Number); const b = s.version.version.split(".").map(Number);
    const newer = a[1] > b[1] || (a[1] === b[1] && a[2] > b[2]);
    return newer && now - Date.parse(s.release.published_at) > 6 * HOUR
      ? [issue("release_lag", "A newer stable v2 release has not reached Fork main after 6 hours")] : [];
  });
  const credential = [];
  if (!c.tokenExpiresAt) credential.push(issue("credential_expiry_unknown", "Deployment credential expiry is not registered; inspect account metadata"));
  else {
    const days = (Date.parse(c.tokenExpiresAt) - now) / DAY;
    const stage = [0, 1, 3, 7, 14].find(value => days <= value);
    if (stage !== undefined) credential.push(issue(`credential_expiry_${stage}`, `Deployment credential recorded expiry: ${c.tokenExpiresAt}; stage ${stage} days; ${c.tokenExpiryVerified === true ? "operator verified" : "historical record, not verified"}. Renew manually; monitor does not inspect secrets.`));
  }
  if (c.testNotificationId) credential.push(issue(`test_${c.testNotificationId}`, "TEST: independent update monitor notification delivery check", { immediate: true }));
  groups.credential = { known: true, issues: credential };
  return groups;
}

export function transition(previous, observations, now) {
  const incidents = {};
  const events = [];
  const prior = previous.incidents ?? {};
  for (const [group, observation] of Object.entries(observations)) {
    if (!observation.known) {
      for (const [id, old] of Object.entries(prior)) if (old.group === group) incidents[id] = { ...old, count: 0 };
    }
    for (const item of observation.issues) {
      const old = prior[item.id];
      const active = { ...item, group, firstSeen: old?.firstSeen ?? now, count: (old?.count ?? 0) + 1, notified: old?.notified ?? false };
      incidents[item.id] = active;
      if (!active.notified && (item.immediate || active.count >= 2) && now - active.firstSeen >= (item.graceMs ?? 0)) events.push({ type: "alert", id: item.id, message: item.message });
    }
  }
  for (const [id, old] of Object.entries(prior)) {
    if (!observations[old.group]) { incidents[id] = old; continue; }
    if (incidents[id] || !old.notified) continue;
    // Crossing an expiry threshold is escalation, not credential renewal.
    if (id.startsWith("credential_expiry_") && observations.credential.issues.some(item => item.id.startsWith("credential_expiry_"))) continue;
    events.push({ type: "recovery", id, message: `Resolved: ${old.message}` });
  }
  // Failed recovery delivery survives subsequent healthy observations. If the
  // incident reappears, cancel its obsolete recovery instead of claiming green.
  for (const event of previous.pending ?? []) if (event.type === "recovery" && !incidents[event.id]
    && !events.some(item => item.id === event.id && item.type === event.type)) events.push(event);
  return { incidents, events };
}

export async function runMonitor(env, { now = Date.now(), collect = collectSnapshot, notify } = {}) {
  const c = readConfig(env);
  const transports = typeof notify === "function" ? { default: notify } : notify;
  if (!env.STATE || !transports || !Object.keys(transports).length || Object.values(transports).some(send => typeof send !== "function")) throw new Error("STATE and notification transports required");
  if (Date.parse(c.activatedAt) > now + 5 * 60000) throw new Error("Activation time is in the future");
  const raw = await env.STATE.get(STATE_KEY);
  const previous = raw === null ? {} : JSON.parse(raw);
  if (!previous || typeof previous !== "object" || Array.isArray(previous)) throw new Error("Invalid monitor state");
  const observations = inspectSnapshot(await collect(c), c, now);
  const state = { channels: {}, lastCheckAt: now };
  for (const channel of Object.keys(transports)) {
    const old = previous.channels?.[channel] ?? {};
    const next = transition(old, observations, now);
    state.channels[channel] = { incidents: next.incidents, pending: next.events, lastNotificationAt: old.lastNotificationAt ?? null, deliveryFailed: false };
  }
  // Record pending delivery before trying to send; a rejected transport cannot
  // acknowledge an alert. This is at-least-once, not exactly-once delivery.
  await env.STATE.put(STATE_KEY, JSON.stringify(state));
  let notificationCount = 0;
  let failed = false;
  for (const [channel, send] of Object.entries(transports)) {
    const delivery = state.channels[channel];
    if (!delivery.pending.length) continue;
    try {
      await send(delivery.pending, c);
      notificationCount += delivery.pending.length;
      for (const event of delivery.pending) if (event.type === "alert" && delivery.incidents[event.id]) delivery.incidents[event.id].notified = true;
      delivery.pending = []; delivery.lastNotificationAt = now;
    } catch {
      delivery.deliveryFailed = true; failed = true;
    }
    await env.STATE.put(STATE_KEY, JSON.stringify(state));
  }
  if (failed) throw new Error("Notification delivery failed; pending events retained per channel");
  const incidentCount = new Set(Object.values(state.channels).flatMap(channel => Object.keys(channel.incidents))).size;
  return { checkedAt: now, incidentCount, notificationCount };
}

export function monitorHealth(state, now = Date.now()) {
  const fresh = Number.isFinite(state?.lastCheckAt) && now >= state.lastCheckAt && now - state.lastCheckAt <= 45 * 60000;
  const channels = Object.values(state?.channels ?? {});
  const ok = fresh && channels.length > 0 && channels.every(channel => !channel.deliveryFailed && !channel.pending?.length && Object.keys(channel.incidents ?? {}).length === 0);
  return Response.json({ ok, lastCheckAt: state?.lastCheckAt ?? null }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}

export async function readMonitorHealth(env) {
  try { return monitorHealth(JSON.parse(await env.STATE.get(STATE_KEY))); }
  catch { return monitorHealth(null); }
}
