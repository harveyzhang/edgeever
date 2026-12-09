const labels = {
  workflow_disabled: "更新工作流已停用", updater_stale: "超过 4 小时没有更新检查", schedule_stale: "超过 4 小时没有真实定时触发",
  update_failed: "更新检查或部署失败", update_stalled: "更新任务停滞超过 2 小时", production_invariant: "生产服务状态异常",
  build_mismatch: "云端构建落后于 Fork main 超过 45 分钟", anonymous_access: "匿名访问未按预期拒绝",
  release_lag: "正式新版超过 6 小时未进入 Fork main", credential_expiry_unknown: "部署凭据到期时间待核实",
};

export function notificationText(events, c) {
  const lines = events.map(event => {
    const label = labels[event.id] ?? (event.id.startsWith("credential_expiry_") ? "部署凭据即将到期或已到期" : event.id.startsWith("test_") ? "通知链路测试" : "监测数据暂不可用");
    return `${event.type === "recovery" ? "已恢复" : "需处理"}：${label} [${event.id}]\n${event.message}`;
  });
  return ["EdgeEver 更新监测", ...lines, `更新记录：https://github.com/${c.repo}/actions/workflows/${c.workflow}`, `服务：${c.origin}`, "本通知不包含笔记内容。失败检查不会被绕过；凭据到期需人工续期。"].join("\n\n");
}

export async function sendFeishu(events, config, env, fetcher = fetch, now = Date.now()) {
  let url;
  try { url = new URL(env.FEISHU_WEBHOOK); } catch { throw new Error("Feishu configuration incomplete"); }
  if (url.protocol !== "https:" || url.hostname !== "open.feishu.cn" || url.port || url.username || url.password || url.search || url.hash
    || !/^\/open-apis\/bot\/v2\/hook\/[a-zA-Z0-9-]+$/.test(url.pathname)
    || typeof env.FEISHU_SIGNING_SECRET !== "string" || !env.FEISHU_SIGNING_SECRET.length) throw new Error("Feishu configuration invalid");
  try {
    const timestamp = String(Math.floor(now / 1000));
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(`${timestamp}\n${env.FEISHU_SIGNING_SECRET}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new Uint8Array()));
    const sign = btoa(String.fromCharCode(...signature));
    const body = JSON.stringify({ timestamp, sign, msg_type: "text", content: { text: notificationText(events, config) } });
    if (new TextEncoder().encode(body).length > 20000) throw new Error("Payload too large");
    const response = await fetcher(url.href, { method: "POST", redirect: "error", signal: AbortSignal.timeout(10000), headers: { "Content-Type": "application/json" }, body });
    if (!response.ok || (await response.json()).code !== 0) throw new Error("Rejected");
  } catch { throw new Error("Feishu delivery failed"); }
}

export async function sendEmail(events, config, provider) {
  try {
    const result = await provider.send({
      from: config.emailFrom, to: config.emailTo,
      subject: `EdgeEver 更新监测：${events.some(event => event.type === "alert") ? "需要处理" : "已恢复"}`,
      text: notificationText(events, config),
    });
    if (!result?.messageId) throw new Error("Missing provider acknowledgement");
  } catch { throw new Error("Email delivery failed"); }
}
