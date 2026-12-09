# 独立更新监测

将 `monitor-worker.mjs` 部署为**单独的 Cloudflare Worker**，使用独立 KV。
不使用笔记 D1/R2、部署令牌、GitHub Token、本机 CLI 登录或本机定时任务。
源码位于受保护的 `scripts/fork-update`，不被上游同步覆盖。

| 条件 | 阈值 |
|---|---|
| 工作流停用 / main 最近完成的更新失败 | 连续两次观察 |
| 没有 main 运行 / 没有真实 schedule 事件 | 超过 4 小时，连续两次观察 |
| 更新执行或排队停滞 | 超过 2 小时，连续两次观察 |
| 正式 v2 新版未进入 Fork main | 超过 6 小时，连续两次观察 |
| 生产构建与 main 精确 SHA 不同 | 首次发现起超过 45 分钟，至少两次观察 |
| 生产健康、认证、存储或匿名 401 约束异常 | 立即 |
| API 不可达或格式异常 | 连续两次；原未解决问题保持打开 |
| 已登记部署凭据到期 | 提前 14/7/3/1 天和过期，各阶段一次 |

人工检查不会重置定时时钟。`activatedAt` 仅提供首次启用的 4 小时宽限，日常
重新部署不要修改。重试正在执行不代表此前失败已经恢复。到期提醒使用人工
登记元数据，**不验证或续期真实凭据**；轮换后更新日期，查过账号元数据才
标记为已验证。

邮箱和飞书各自保存待发送和已确认状态；一路失败不重发另一路已成功的提醒。
仅向收到过故障通知的渠道发送恢复通知。投递失败下次 cron 重试；飞书 HTTP
200 但业务码失败仍按失败处理。KV 最终一致性、发送后未落盘即崩溃等情况
可能重复投递，不能承诺严格只发一次。

## 启用与验收

1. 将 `monitor.example.json` 复制到私有运维配置，替换所有占位值，创建独立
   KV `STATE`，不绑定主服务 D1/R2。账号 ID、邮箱、生产域名、到期日和秘密
   不提交公开仓库。
2. 在专用告警子域配置 Cloudflare Email Sending。激活前审核 DNS 清单，
   保留原有收信配置。验证本人邮箱，将 `EMAIL` 限定为该收件人和指定发件人。
   向已验证地址发信无需升级 Workers Paid；费用变化以实际账号检查为准。
3. 飞书使用仅本人参与的通知群和签名自定义机器人。由本人在云端控制台将
   `FEISHU_WEBHOOK`、`FEISHU_SIGNING_SECRET` 填入加密 Secret；不导出本机
   广权限应用凭据，不将秘密放入配置、Git、命令参数或日志。
4. 将 `WATCH_CONFIG` 配置为 JSON 字符串。首次使用唯一、非秘密的
   `testNotificationId` 验证投递。通过已登录的控制台或已授权部署入口上传
   Worker。KV 和双渠道都配置好之前保持 cron 关闭。
5. 设置 `11,26,41,56 * * * *`，观察真实 scheduled 事件，确认**两路均收到**
   测试提醒。移除测试标识后验证恢复通知和下一周期不重复。登记时间和回执；
   服务商接受请求不等于邮箱已收到，更不等于已阅读。

`GET /health` 仅暴露 `ok`、`lastCheckAt`；超过 45 分钟未执行、存在故障、
待发送或投递失败时返回 503。HTTP 不能触发检查或发信。可由外部在线监测
服务检查端点；未接入时，Cloudflare 整体故障可能同时影响服务和监测而无法
提醒。有限监测链不能提供绝对保证。匿名 GitHub 限流按数据不可用处理，
不冒充更新成功。每轮最多八个只读请求，不绕过发布检查、不自动回滚数据库。

停用时只移除本监测 Worker 的 cron。更新代码时保留 KV 去重状态，日常清理
不要删除。机器人凭据泄露时由所有者轮换。仅上传源码不代表监测已上线。

```sh
node --test scripts/fork-update/monitor.test.mjs scripts/fork-update/monitor-notify.test.mjs scripts/fork-update/monitor-worker.test.mjs
```

测试覆盖人工成功掩盖定时停更、传播宽限、部分网络失败、到期阶段、双渠道
重试、恢复、HMAC、业务错误、收件人限制和只读 HTTP；不替代真实 cron 和投递。

依据：[Cron](https://developers.cloudflare.com/workers/configuration/cron-triggers/)、
[邮件 API](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/)、
[GitHub 运行记录](https://docs.github.com/en/rest/actions/workflow-runs)、
[飞书自定义机器人](https://open.feishu.cn/document/client-docs/bot-v3/add-custom-bot)。
