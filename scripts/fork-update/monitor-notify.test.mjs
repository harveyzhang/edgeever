import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { sendFeishu, sendEmail } from "./monitor-notify.mjs";

const events = [{ type: "alert", id: "schedule_stale", message: "Scheduled updater is stale" }];
const config = { repo: "example/deployment", origin: "https://notes.example.com", workflow: "sync.yml", emailFrom: "monitor@example.com", emailTo: "owner@example.com" };
const env = { FEISHU_WEBHOOK: "https://open.feishu.cn/open-apis/bot/v2/hook/test-only", FEISHU_SIGNING_SECRET: "synthetic-test-secret" };

test("Feishu signs empty body with timestamp newline secret and checks business success", async () => {
  let request;
  await sendFeishu(events, config, env, async (url, options) => { request = { url, options }; return Response.json({ code: 0 }); }, 1800000000000);
  const payload = JSON.parse(request.options.body);
  assert.equal(request.options.method, "POST"); assert.equal(request.options.redirect, "error");
  assert.equal(payload.sign, createHmac("sha256", `1800000000\n${env.FEISHU_SIGNING_SECRET}`).digest("base64"));
  assert.equal(payload.timestamp, "1800000000"); assert.equal(payload.msg_type, "text");
  assert.ok(payload.content.text.includes("EdgeEver"));
  for (const response of [Response.json({ code: 19024 }), Response.json({}, { status: 503 }), Response.json({})]) {
    await assert.rejects(sendFeishu(events, config, env, async () => response), /Feishu delivery failed/);
  }
});
test("Feishu rejects off-domain URLs, unsigned configuration and credential leakage", async () => {
  for (const value of ["http://open.feishu.cn/open-apis/bot/v2/hook/test-only", "https://evil.example/hook", `${env.FEISHU_WEBHOOK}?secret=x`]) {
    await assert.rejects(sendFeishu(events, config, { ...env, FEISHU_WEBHOOK: value }), /configuration/);
  }
  await assert.rejects(sendFeishu(events, config, { ...env, FEISHU_SIGNING_SECRET: "" }), /configuration/);
  await assert.rejects(sendFeishu(events, config, env, async () => { throw new Error(env.FEISHU_WEBHOOK); }), error => !error.message.includes("hook/") && /delivery failed/.test(error.message));
});
test("email uses only configured recipient and requires provider acknowledgement", async () => {
  let message;
  const provider = { async send(value) { message = value; return { messageId: "test-only" }; } };
  await sendEmail(events, config, provider);
  assert.equal(message.to, config.emailTo); assert.equal(message.from, config.emailFrom);
  assert.ok(message.subject.includes("EdgeEver")); assert.ok(message.text.includes("schedule_stale"));
  assert.equal(message.cc, undefined); assert.equal(message.bcc, undefined);
  await assert.rejects(sendEmail(events, config, { send: async () => ({}) }), /Email delivery failed/);
});
