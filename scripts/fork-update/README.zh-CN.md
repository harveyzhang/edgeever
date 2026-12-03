# Fork 全自动验证与部署

定时工作流每六小时发现原作者最新正式 v2 版本，固定其完整上游提交，并用可信
Fork 更新器准备候选。开启 `EDGEEVER_AUTO_UPDATE_ENABLED=true` 后，两组检查
全部通过才推送 `main` 并触发 Cloudflare 构建，**不再逐版本请求批准**。候选
未变化时不创建提交、不重复构建。GitHub 定时触发可能延迟，长期不活跃的公共
Fork 定时任务也可能被平台暂停。

## 配置与模式

1. 通过 Workers Builds 将现有 Worker 连接到本 Fork 的 `main`，关闭预览构建，
   保留现有运行时认证、D1/R2 绑定和专用部署令牌。
2. 构建命令：`EDGE_EVER_DEPLOYMENT_TRIGGER=main_push EDGE_EVER_DEPLOYMENT_METHOD=cloudflare_workers_builds bun run build:cloudflare`；
   部署命令：`bun run deploy:cloudflare-builds`。
3. 设置 HTTPS 服务源地址 `EDGEEVER_PRODUCTION_URL`，核对构建配置后设置
   `EDGEEVER_CF_BUILDS_READY=true`。
4. 一次性设置 `EDGEEVER_AUTO_UPDATE_ENABLED=true` 开启自动发布；设为 `false`
   暂停后续新运行的自动发布，变化候选仍会检查。排队或运行中的任务可能保留
   已启用的变量快照；要立即停止，还须在推送前取消在途工作流。已提交的 CF
   构建需另行处理。保持独立数据备份；本工作流不会自动导出笔记及附件备份。

Run workflow 模式：

- `auto`（默认）：发现最新正式版，与定时任务执行同一规则；`release_tag` 和
  `approved_commit` 留空，可用于立即执行一次自动更新检查。
- `check`：只检查，绝不推送；可用 `release_tag` 指定正式版。这也是非 main
  开发分支唯一可运行的模式。
- `manual`：维护用的指定版本重建，包括相同版本；需要正式标签和完整
  `approved_commit`。暂停自动发布时，仍可显式使用此维护模式。

保留上游仓库身份、正式发布、标签移动、版本倒退、旧迁移不可变、候选树及
Fork main 并发变化检查。候选 job 不持有写权限或 CF 部署凭据；发布 job 只
执行可信更新器并普通推送。候选不能替换更新器、对应测试或工作流。

检查失败阻止发布，当前生产保持原版本。更新器不会自动修补任意上游代码或
忽略失败检查；上游官方工作流变化时，保留在 Fork 中的工作流及契约测试可能
需要审阅维护。不要用 Sync fork 绕过检查。

已审阅的临时修复放在可信更新器 `candidate-fixes.mjs`，按完整上游 SHA 和文件
修复前后 SHA-256 精确匹配，再纳入候选树验证。当前仅针对 v2.38.0 的插件撤销
循环移除多余数组复制；上游其他提交不套用，源码不匹配直接失败。resolve、
verify、publish 均重建同一个修复后候选，完整 lint、类型、构建和测试仍须通过。
这不是自动修改任意上游代码的授权。后续正式版本不需要此补丁时自然跳过。

生产 job 等待精确发布构建，检查认证、D1/R2、OpenAPI 和匿名笔记拒绝。推送
成功不等于上线成功。部署失败会报告，不自动回滚数据库迁移；保留旧 Worker
及对应备份。登录业务验收和备份恢复仍独立验证。部署令牌应在到期前续期；
GitHub 与 Cloudflare 执行更新，不依赖本机常开。

测试：

```sh
node --test scripts/fork-update/policy.test.mjs scripts/fork-update/publication.test.mjs scripts/fork-update/verify-production.test.mjs scripts/fork-update/candidate-fixes.test.mjs
bun test scripts/fork-update/gate.test.mjs scripts/fork-update/prepare.test.mjs scripts/verify-upstream-target.test.mjs tests/deployment-entrypoints.test.ts scripts/docker-release.test.mjs
```
