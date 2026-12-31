# 安全策略

## 报告安全漏洞

如果你在 Izzy 中发现了潜在的安全漏洞，**请勿直接创建公开 Issue**。

- 优先通过 GitHub 仓库的 **Security → Report a vulnerability**（Private Vulnerability Reporting）提交私密报告。
- 请在报告中尽可能包含：受影响的版本/提交哈希、复现步骤、潜在影响范围及修复建议。

## 安全模型说明

在评估与使用 Izzy 时，请了解以下设计取舍：

1. **Agent Full Access 执行模式**
   - 本地会话主模式默认跳过工具审批弹窗（`codex`: `approvalPolicy: "never"` + `danger-full-access`；`agy`: `--dangerously-skip-permissions`）。这意味着 Agent 可以直接执行终端命令和修改工作区文件。
   - 请仅在可信仓库与隔离的个人开发环境中运行，避免在包含敏感生产凭据的环境中直接授权未受审阅的提示词或第三方指令。
2. **本地 Daemon 监听与鉴权**
   - 开发态（`pnpm dev:desktop` / `pnpm dev:daemon`）默认仅绑定 `127.0.0.1:41932`。
   - 打包版默认绑定 `0.0.0.0:41931` 以支持局域网扫码配对；所有 `/api/*` 与 `/api/ws` 均要求 256-bit 随机 Bearer Token 或经配对签发的 `HttpOnly`、`SameSite=Strict` 设备 Cookie，且写操作校验同源请求头。
   - 配对码仅在用户打开配对弹窗后生成（120 秒有效期、单次使用、连续失败 5 次锁定 5 分钟）。
   - 如果不需要局域网配对，请设置 `IZZY_HOST=127.0.0.1` 将监听收紧为仅本机回环。
3. **Tailscale Serve 与远程访问**
   - 默认不会在启动时自动修改系统 `tailscale serve` 配置。仅在用户主动点击配对弹窗中的「开启 Tailscale」或显式设置 `IZZY_DISABLE_TAILSCALE_AUTO_SERVE=0` 时启用。
4. **外部分享链接**
   - 分享本地开发服务器会将对应端口流量通过当前主机反向代理至外部访问者。请勿分享包含敏感管理后台或调试接口的端口，建议按需启用口令保护与过期时间，并在使用后及时撤销分享。
   - 可选的分享口令明文仅保存在本机 `~/.izzy/izzy.db` 中供宿主查看和再次复制链接，绝不会下发给外部分享访客；外部解锁校验始终使用 scrypt 哈希与 HMAC 签名 `HttpOnly` Cookie。
