import { runMonitor, readMonitorHealth } from "./monitor.mjs";
import { sendEmail, sendFeishu } from "./monitor-notify.mjs";

export default {
  async scheduled(_controller, env) {
    // Both transports keep independent incident and acknowledgement state.
    const result = await runMonitor(env, { notify: {
      email: (events, config) => sendEmail(events, config, env.EMAIL),
      feishu: (events, config) => sendFeishu(events, config, env),
    } });
    console.log(JSON.stringify({ event: "update_monitor_check", ...result }));
  },
  async fetch(request, env) {
    if (request.method !== "GET" || new URL(request.url).pathname !== "/health") return new Response("Not found", { status: 404 });
    return readMonitorHealth(env);
  },
};
