# Fork 受控部署

定时任务只验证最新稳定候选，不推送。手动 `publish=true` 必须提供正式版
`release_tag` 和完整 `approved_commit`。推送前核验上游身份、旧迁移不可变、
候选树及 Fork 基线未变化，只允许普通快进推送。

启用发布前：

1. 将现有 Worker 通过 Workers Builds 连接到本 Fork 的 `main`，关闭预览构建；
   复用现有运行时认证 Secret、D1、R2 绑定和专用构建令牌。
2. 构建命令使用 `EDGE_EVER_DEPLOYMENT_TRIGGER=main_push EDGE_EVER_DEPLOYMENT_METHOD=cloudflare_workers_builds bun run build:cloudflare`，
   部署命令使用 `bun run deploy:cloudflare-builds`。
3. 将仓库变量 `EDGEEVER_PRODUCTION_URL` 设置为 HTTPS 服务源地址。连接和构建
   配置核对完成后，才设置 `EDGEEVER_CF_BUILDS_READY=true`；未就绪时禁止推送。
4. 制作当前数据备份、审阅具体版本，再批准手动运行。产品树相同也会生成新的
   发布提交，以便触发构建。不要通过 GitHub Sync fork 绕过闸门。

生产核验使用可信基线脚本，不持有 Cloudflare 凭据，等待线上出现本次推送的
精确构建号，再检查认证、D1/R2、OpenAPI 和匿名笔记请求被拒绝。超时或不满足
条件会使任务失败，不能把推送成功当作部署完成。登录后的笔记/附件验收和备份
恢复仍需单独完成。

部署失败时先检查 Cloudflare Builds 和生产核验日志。保留旧 Worker 版本及
配套数据备份；代码回退不能撤销数据库迁移，不自动回退迁移。构建令牌应在
到期前轮换。服务运行不依赖本机常开，但令牌过期会阻止后续部署。

测试：`node --test scripts/fork-update/publication.test.mjs scripts/fork-update/verify-production.test.mjs`。

本 Fork 有意保留可信工作流。新版上游测试若断言官方工作流的精确文本，需随
产品变更审阅兼容性；不能禁用失败检查，也不能将这些失败当作生产故障。
