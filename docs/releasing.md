# 开发、本地狗粮与发版流程

Izzy 采用 **单主干（Trunk-Based Development）** 模式：不维护长期 `develop` 分支，只保留 `main` 作为集成主干，用 Git Tag（`v*`）与 GitHub Release 定义稳定版本。

## 1. 日常开发与本地狗粮

1. 在独立 Worktree 中开发单个功能或修复。
2. 涉及数据库 schema 变更或风险较大的改动时，先用开发态试跑（数据自动隔离至 `~/.izzy-dev`，监听 `127.0.0.1:41932`，不会影响日常数据）：
   ```bash
   pnpm dev:desktop
   ```
3. 验证基本可用后，直接在当前 Worktree 打包安装到 `/Applications/Izzy.app` 进行日常狗粮自用（完全不影响 GitHub 远端）：
   ```bash
   pnpm install:mac
   ```

### 可选：本地稳定签名以保留 macOS 系统权限

默认情况下，`package-mac.mjs` 使用 ad-hoc 签名（`codesign --sign -`），零配置且不会读取本机钥匙串。但由于 ad-hoc 产物每次重装都会改变 `cdhash`，macOS TCC 会将其视为新应用并要求重新授予文稿、桌面、下载、本地网络、麦克风、通知等权限。

如需在本地反复重装时保留系统权限，可显式指定一张稳定的代码签名证书（通过 `@electron/osx-sign` 与 `apps/desktop/entitlements.mac.plist` 签名，且不会修改仓库配置）：

1. **在 `~/.zshrc` 中持久化配置（跨所有 git worktree 生效、不入库）**：
   ```bash
   export IZZY_CODESIGN_IDENTITY="Developer ID Application: <Your Name> (<TEAM_ID>)"
   # 或 Apple Development 证书：
   # export IZZY_CODESIGN_IDENTITY="Apple Development: <Your Name> (<TEAM_ID>)"
   # 或下方的免费本地自签名证书：
   # export IZZY_CODESIGN_IDENTITY="Izzy Local Dev"
   ```
   也支持单次命令行覆盖（优先级高于环境变量，传入 `-` 或 `ad-hoc` 可强制回退为 ad-hoc）：
   ```bash
   pnpm --filter @izzy/desktop package:mac -- --sign-identity "Izzy Local Dev"
   pnpm --filter @izzy/desktop package:mac -- --sign-identity -
   ```

2. **无付费 Apple 开发者账号时创建免费本地自签名证书**：
   1. 打开「钥匙串访问」→ 菜单栏「钥匙串访问」→「证书助理」→「创建证书…」。
   2. 名称填写 `Izzy Local Dev`，身份类型选「自签名根证书」，证书类型选「代码签名」，创建到「登录」钥匙串。
   3. 双击该证书展开「信任」，将「代码签名」设为「始终信任」，然后运行 `security find-identity -v -p codesigning` 确认已列出有效签名身份。

3. **签名参数默认值与环境变量覆盖**：
   - `Developer ID Application:` 证书默认开启 Hardened Runtime 并使用 Apple TSA 时间戳。
   - 其他证书（含 `Apple Development` 与本地自签名证书）默认关闭 Hardened Runtime 且 `timestamp: 'none'`，避免离线或非 Apple 证书被 TSA 拒绝。
   - 如需覆盖默认行为，可设置：
     - `IZZY_CODESIGN_TIMESTAMP=none`（离线或自定义 TSA URL）
     - `IZZY_CODESIGN_HARDENED_RUNTIME=1` / `0`（显式开关 Hardened Runtime）
     - `IZZY_CODESIGN_KEYCHAIN=/path/to/login.keychain-db`（指定钥匙串路径）

> 首次从 ad-hoc 切换至稳定证书后，macOS 仍会要求重新授权一次系统权限；此后使用同一证书重装将保持既有授权。

## 2. 合入 `main`

确认本地自用稳定后，先执行检查与测试，再合入 `main` 并推送：

```bash
pnpm check
pnpm test
git push origin main
```

- 日常提交到 `main` **不修改版本号、不打 tag**。
- GitHub Actions [CI](https://github.com/takeItIzzy/izzy/actions/workflows/ci.yml) 会自动在 `ubuntu-latest` 上校验类型、格式、lint、设计系统门禁、构建与全量单元测试。
- `main` 已配置仓库 Ruleset：禁止删除与非 fast-forward 强推。

## 3. 发布稳定版 / 预发布版

攒够一批经过本地狗粮验证的改动后，执行以下 4 条命令：

```bash
pnpm bump 0.2.0
git commit -am "chore: release v0.2.0"
git tag -a v0.2.0 -m "Release v0.2.0"
git push origin main --follow-tags
```

推送 `v*` tag 后，[Release Workflow](https://github.com/takeItIzzy/izzy/actions/workflows/release.yml) 会自动完成：

1. **校验（`ubuntu-latest`）**：检查 5 个 `package.json` 版本号均与 tag 一致（`node scripts/bump-version.mjs --check "$GITHUB_REF_NAME"`），并运行 `pnpm check` 与全量串行测试。
2. **Apple Silicon 打包（`macos-15` runner）**：构建并随包分发 `sharp` 的 `darwin-arm64` 原生依赖，ad-hoc 签名 `arm64` 应用，生成 `Izzy-<tag>-mac-arm64.dmg`（官方 Release 仅面向 Apple Silicon `arm64`）。
3. **发布 GitHub Release（`ubuntu-latest`）**：生成 `SHA256SUMS.txt`，创建 Release（或向已有 Release 覆写上传资产），并附上自动生成的变更说明与 ad-hoc 签名首次打开提示。若 tag 含 `-` 后缀（例如 `v0.2.0-rc.1`），会自动标记为 **Pre-release**。

如需在不发布 Release 的前提下演练打包流程，可在 GitHub Actions 页面手动触发 `Release` workflow（`workflow_dispatch`，默认 `dry_run=true`）。

### 版本号约定

- `0.x.y` 期间：新功能或破坏性调整递增 `minor`（`0.2.0`），bug 修复递增 `patch`（`0.1.1`）。
- 可随时用 `node scripts/bump-version.mjs --check [tagOrVersion]` 校验 5 个 manifest 版本是否一致。
