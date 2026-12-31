<div align="center">
  <img src="apps/web/public/izzy-logo.svg" alt="Izzy Logo" width="84" height="84" />
  <h1>Izzy</h1>
  <p><strong>一个个人风格浓烈的 ADE（Agent Development Environment）</strong></p>
  <p>Electron 超薄桌面壳 · Node.js 本地 Daemon · React 19 Web UI · 官方 CLI 原生接入</p>

  <p>
    <a href="https://github.com/takeItIzzy/izzy/actions/workflows/ci.yml">
      <img src="https://github.com/takeItIzzy/izzy/actions/workflows/ci.yml/badge.svg" alt="CI" />
    </a>
    <a href="https://github.com/takeItIzzy/izzy/releases">
      <img src="https://img.shields.io/github/v/release/takeItIzzy/izzy?label=release&color=blue" alt="GitHub Release" />
    </a>
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT" />
    </a>
    <img src="https://img.shields.io/badge/platform-macOS-lightgrey.svg" alt="Platform: macOS" />
    <img src="https://img.shields.io/badge/node-%3E%3D22.16-brightgreen.svg" alt="Node >= 22.16" />
  </p>

  <p>
    <a href="#设计理念与取舍">设计理念与取舍</a> ·
    <a href="#核心亮点">核心亮点</a> ·
    <a href="#当前边界与说明">当前边界</a> ·
    <a href="#架构设计">架构设计</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="#安全模型与网络边界">安全模型</a> ·
    <a href="#进阶配置">进阶配置</a> ·
    <a href="#开发与贡献">开发指南</a>
  </p>
</div>

<br />

<img alt="Izzy 主工作台预览（浅色 / 深色双主题对比）：三栏布局、对话流、Artifact 预览抽屉" src="docs/assets/hero.png" width="100%" />

<br />

## 设计理念与取舍

> [!NOTE]
> **Izzy 是一个个人风格非常浓烈的项目，不一定适合所有人。**
> 面向大众的通用工具必须不断向“最大公约数”妥协；而 Izzy 里几乎每一处 UI/UX、交互节奏与边界取舍，都直接长在作者每天的真实开发工作流之上。如果你正好认同这些取舍，欢迎直接拿去用；如果不合胃口，也非常欢迎按自己的习惯魔改，或把它当作手搓自己专属 ADE 的参考起点。

围绕个人高频开发场景，Izzy 做了五条很明确、也很有个人立场的取舍：

1. **全系统只留一个大管家（Butler），不做多 Bot 市场**
   维护一堆不同名字、不同人设的 Bot 本身就是新的心智噪音，而完全黑盒的通用 Bot 跑复杂工程任务又让人心里发虚。Izzy 只保留唯一一个管家作为零过载的轻量入口——但管家派出去的每一项活，背后都是完全透明的标准会话或工作流。不想管细节时和管家聊，哪一刻想钻进去看过程或亲自接管改两句指令，随时拥有 100% 掌控权。
2. **Git 仓库强制只通过 Worktree 创建**
   Izzy 禁止让 Agent 直接在你的主仓库工作目录里原地改代码。所有 Git 仓库工作区在首轮发送时都会自动创建离头 Worktree（默认全局上限 15 个，按 LRU 淘汰）。在淘汰或归档前，都会实时检查未提交变更与未合入提交；只要检测到脏状态就立即阻断并交由你决策，绝不静默丢弃改动。
3. **默认给予 Agent 完全访问权限（Full Access，无工具审批弹窗）**
   在多会话、多工作流高频并发编排的节奏里，反复弹窗确认命令与文件编辑会把人重新拉回“点同意按钮的守门员”。在**个人受控开发环境 + Git Worktree 隔离**的前提下，Izzy 主动选择默认放行（`codex` 为 `approvalPolicy: "never"` + `danger-full-access`，`agy` 为 `--dangerously-skip-permissions`），把人的注意力留给方案推演、产物审查与关键决策。
4. **官方 CLI 零反代（BYOS）**
   直接复用宿主机已安装并登录的官方 CLI 与个人订阅（当前仅支持 Codex 与 Antigravity），零 Cookie 抓包、零反代、零跨订阅原始历史重放。
5. **克制做减法**
   不内置重型代码编辑器、不做内置 PTY 终端、不做插件市场，也不把桌面端界面原封不动硬塞进手机小屏——每多一个多余的开关，明天都会变成自己的视觉噪音。

---

## 核心亮点

### 1. 管家 · 任务 · 工作区 · 会话 · 工作流的顺滑流转

Izzy 里的五个核心概念不是彼此割裂的功能页，而是共用同一套状态机与实时事件流（WebSocket），围绕你的思考节奏自然衔接：

- **大管家（Butler）**：全局唯一的轻量协调入口，带有长期记忆与危险操作确认卡。随口交代一件事，即可在后台异步创建或派发工作区、会话、任务与工作流，自动订阅下游状态（Watch），完成后把结果汇总回流给你。
- **任务（Task）**：跨工作区追踪待办事项、状态与优先级，支持关联多个工作区，并可在任意对话中通过 `@` 直接引用任务或工作流上下文。
- **工作区（Workspace）与多会话（Session）**：以「工作目录 → 工作区（独立 Worktree）→ 多会话 / 侧边子对话」组织并行上下文。运行中光晕（Aura）、等待人工确认、未读状态会在侧边栏、顶栏、大管家与工作流节点间实时同步联动。
- **会话原地纳管为工作流（Workflow）**：日常干活不需要一开始就纠结“这件事值不值得建流水线”。先在一个普通会话里和 Agent 把方案聊透、甚至跑出 Demo；方案一旦敲定，点一下按钮即可将当前会话**原地变成 Workflow 的初始节点**——此前的所有上下文与产出文档原封不动保留，随后沿着预设 DAG 自动接力推进（支持跨 Provider 节点混编、带次数上限的对抗式审查回环、人工拍板节点与子工作流）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/workflow-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/workflow-light.png" />
  <img alt="Izzy 工作流执行实例视图：节点状态追踪、产物交接与审查回环" src="docs/assets/workflow-light.png" width="100%" />
</picture>

### 2. 像审文档一样批注：对话划词与网页元素批注

- **对话行内划词批注**：不用再反复写“针对你上面第三段第二句……”。直接在 Agent 回复或 Markdown 正文上划词留多条批注，统一收进输入框上方的「待提交批注」托盘（支持一键定位、编辑、删除或转交侧边子对话），最后连同本轮要求一次性发回。
- **网页元素与 HTML 产物批注**：在内置浏览器或 HTML 原型预览里直接点选 DOM 元素打点评论，自动带上元素锚点与局部截图上下文。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/annotations-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/annotations-light.png" />
  <img alt="Izzy 对话划词批注：正文多处高亮锚点与待提交批注托盘" src="docs/assets/annotations-light.png" width="100%" />
</picture>

### 3. 侧边子对话、待发队列与运行中纠偏

- **侧边子对话（Side Chat）**：主线聊到一半冒出旁枝问题，或想找另一家模型做独立评估，随时在当前会话右侧滑出独立子对话（可切换任意模型，不污染主线程上下文）。
- **待发队列与运行中纠偏（Queue & Steer）**：Agent 正在跑长任务时不用干等——后续补充指令直接排进输入框上方队列，支持拖拽排序、编辑，以及将多条排队消息拖拽合并为一并发送，回合结束后按序自动接力；需要中途改方向时也可以直接纠偏转向。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sidechat-queue-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/sidechat-queue-light.png" />
  <img alt="Izzy 侧边子对话与待发队列：运行中回合、排队消息与独立模型侧边问答" src="docs/assets/sidechat-queue-light.png" width="100%" />
</picture>

### 4. 跨端一致的远程访问体验

基于「本地 Daemon + 纯 Web 前端」的架构，Izzy 原生提供跨端一致的远程访问体验：

- **远程桌面端**：换台电脑打开浏览器扫码配对，即获得与宿主机完全一致的桌面工作台——支持远程浏览宿主机目录，并反向代理预览宿主机上启动的本地 dev server。
- **移动端 PWA**：离开工位后掏出手机，看到的依然是同一个管家、同一条跑着的 Workflow，但信息层级按移动端场景重新梳理过；遇到需要拍板的节点点一下即可确认放行，配合 Web Push 实时推送完成与待确认提醒。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/remote-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/remote-light.png" />
  <img alt="Izzy 跨端远程访问体验：远程桌面端会话页与移动端 PWA 首页" src="docs/assets/remote-light.png" width="100%" />
</picture>

### 5. 可交互、可批注的外部分享审查闭环

在方案阶段跑出 HTML 原型或本地可交互 Demo 后，可以直接一键生成可访问的分享链接（内置预检 lint，支持口令保护、有效期与版本锁定）：

- 协作者无需安装任何环境，点开链接就能自己上手交互；
- 哪里不顺手、哪里边界没考虑到，直接在页面元素上点一下留条评论（自动记录元素锚点、操作轨迹与局部截图）；
- 外部评论自动回流到 Izzy，一键交给 Agent 汇总并针对性修改，彻底省掉“共享屏幕演示 + 口头对齐 + 记笔记返工”的沟通损耗。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/share-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/share-light.png" />
  <img alt="Izzy 外部分享与批注回流：外部协作者打点批注与桌面端评论回流" src="docs/assets/share-light.png" width="100%" />
</picture>

### 6. 交付物优先（Artifacts 无限画布）与内置真实 Chromium 浏览器

- **多模态 Artifacts 与 2D 无限画布**：独立交付物自动快照化保存至 `~/.izzy/artifacts/`（工作区归档后依然可读），覆盖 Markdown（GFM / Shiki / Mermaid / KaTeX）、沙箱 HTML（预览 / 源码 / 视口切换）、图片灯箱与视频 HTTP `Range` 206 流式播放。所有产物统一陈列在支持**缩放、平移、拖拽排布、调整卡片尺寸与一键整理**的无限画布上，并保留实时缩略图预览与栈式全屏查看。
- **内置 Chromium 侧边浏览器**：桌面端托管真实 `WebContentsView`，无 `X-Frame-Options` 限制；按需挂载 CDP 会话，支持 Agent 巡检、截图与交互操作，也支持你随时手动浏览登录与点选批注。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/canvas-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/canvas-light.png" />
  <img alt="Izzy 产物无限画布：多模态交付物实时缩略图卡片与自由排布" src="docs/assets/canvas-light.png" width="100%" />
</picture>

---

## 当前边界与说明

为了让预期保持透明，以下三点是目前仓库的真实边界：

1. **平台支持**：官方预编译 Release DMG 仅支持 **macOS Apple Silicon（`arm64`）**。源码开发仍支持跨平台（macOS / Linux / Windows）：内置 `sharp` 会按宿主机架构提供 WebP 压缩，缺失原生依赖或外部工具时自动降级到 macOS `/usr/bin/sips`、`avconvert` / `qlmanage` 或原图 / 原视频 Range `206` 流式透传（桌面打包脚本仍依赖 macOS 工具）。
2. **离线语音听写暂无法开箱启用**：内置的实时语音听写目前对接的是作者本机的另一个私有本地语音项目（启动时会自动探测 `LOCAL_AI_HOME/manifest.json` 与 `ai` CLI），**直接克隆与安装 Izzy 无法直接启用语音功能**。未检测到本地 worker 时语音入口会自动隐藏，不影响其他所有核心功能。
3. **远程访问与外部分享需自配域名**：局域网内支持开箱扫码直连；**跨公网远程访问与外部分享功能目前需要你自己配置域名（或使用本机 Tailscale HTTPS）**，暂未提供内置公共中继域名。**未来可能会考虑开放公共域名**，降低大家直接体验远程协作与分享的门槛。

---

## 架构设计

```mermaid
flowchart TB
    subgraph Clients["客户端层"]
        Desktop["Electron 桌面壳<br/>(apps/desktop)"]
        Web["React 19 Web UI<br/>(apps/web)"]
        Mobile["移动端 PWA<br/>(局域网 / Tailscale HTTPS)"]
    end

    subgraph Daemon["本地守护进程 (apps/daemon)"]
        API["Hono HTTP + WebSocket<br/>(Token / 设备 Cookie 鉴权)"]
        Core["Session Orchestrator · Workflow Engine<br/>Butler · Artifact Store · Worktree Manager"]
        DB[("SQLite WAL<br/>(node:sqlite)")]
        MCP["Local MCP Bridge"]
    end

    subgraph Providers["宿主机官方 CLI (BYOS)"]
        Codex["codex app-server<br/>(OpenAI Codex / ChatGPT)"]
        Agy["agy acp<br/>(Antigravity)"]
    end

    Desktop --> Web
    Desktop -. "WebContentsView + 按需 CDP" .-> Core
    Web <--> API
    Mobile <--> API
    API <--> Core
    Core <--> DB
    Core <--> MCP
    MCP <--> Codex
    MCP <--> Agy
    Core <--> Codex
    Core <--> Agy
```

| 包路径 | 职责说明 |
| :--- | :--- |
| `packages/shared` | 前后端共享领域类型、Zod Schema、REST / WS / Desktop IPC 契约与网页批注运行时脚本 |
| `apps/daemon` | Node.js 22+ 本地守护进程（Hono、内置 `node:sqlite`、Git Worktree 调度、Provider 适配与 MCP Bridge） |
| `apps/web` | React 19 + Vite + Tailwind CSS v4 + Zustand 前端工作台（遵循 L0–L3 + Q 设计系统门禁，支持 Catppuccin 浅/深双色） |
| `apps/desktop` | Electron 45 超薄桌面壳（Daemon 生命周期托管、`WebContentsView` 内置浏览器、系统通知与原生目录选择） |

---

## 快速开始

### 环境要求

| 依赖项 | 要求 | 说明 |
| :--- | :--- | :--- |
| **操作系统** | macOS Apple Silicon（官方 DMG） | 官方预编译 Release 仅提供 `arm64` DMG；源码运行支持 macOS / Linux / Windows（媒体处理按宿主机能力自动降级） |
| **Node.js** | `>= 22.16.0` | 使用内置 `node:sqlite` |
| **包管理器** | `pnpm 12+` | Monorepo workspace 管理 |
| **官方 AI CLI** | 至少安装并登录其一 | OpenAI Codex CLI（`codex`）或 Antigravity CLI（`agy`） |
| **FFmpeg（推荐可选）** | `ffmpeg` / `ffprobe` | 用于远程视频 Poster 抽帧与按需 720p `faststart` 流畅版代理；未安装时 macOS 自动降级至 `qlmanage` / `avconvert`，其他平台回退原视频 HTTP Range `206` 流式播放 |

### 下载稳定版安装包（推荐）

前往 [GitHub Releases](https://github.com/takeItIzzy/izzy/releases) 下载 Apple Silicon（`arm64`）macOS `.dmg` 安装包（`Izzy-<tag>-mac-arm64.dmg` 与 `SHA256SUMS.txt`；当前官方预编译 Release **仅支持 Apple Silicon `arm64`**，Intel Mac 或其他平台请从源码启动）：

1. 打开 `.dmg`，将 `Izzy.app` 拖入 `Applications`。
2. 当前安装包采用 **ad-hoc 签名**（未做 Apple Developer 公证），首次打开前若系统拦截，请执行：

```bash
xattr -dr com.apple.quarantine /Applications/Izzy.app
```

### 从源码启动与打包（开发 / 尝鲜）

> [!NOTE]
> `main` 为持续演进的开发主干（CI 保证可构建）；如需稳定的源码快照，可在克隆后切换到最新 Release tag（例如 `git checkout v0.1.0`）。

```bash
# 1. 克隆仓库并安装依赖
git clone https://github.com/takeItIzzy/izzy.git
cd izzy
pnpm install

# 2. 构建所有工作区包
pnpm build

# 3. 启动桌面端开发模式（数据隔离至 ~/.izzy-dev，监听 127.0.0.1:41932）
pnpm dev:desktop
```

其他常用模式：

- **仅启动 Web 前端开发服务器**：`pnpm dev`（默认 `http://localhost:5173`）
- **仅启动本地 Daemon 开发模式**：`pnpm dev:daemon`
- **本地打包安装至 `/Applications/Izzy.app`**：`pnpm install:mac`（执行本机 ad-hoc 签名，仅建议本机源码构建使用）

---

## 安全模型与网络边界

> [!WARNING]
> **Full Access 默认无审批模式**：这是 Izzy 的核心取舍之一——会话主模式默认跳过工具审批弹窗（`codex` 使用 `approvalPolicy: "never"` + `danger-full-access`，`agy` 使用 `--dangerously-skip-permissions`）。请仅在受信任的代码仓库与受控个人开发环境中使用，避免在包含敏感生产凭据的环境中直接授权未受审阅的指令，并注意依赖 Worktree 边界及时审阅 Git 变更。

> [!IMPORTANT]
> **网络监听与鉴权策略**：
> - **开发态**（`pnpm dev:desktop` / `pnpm dev:daemon`）默认仅绑定 `127.0.0.1:41932`，数据独立存于 `~/.izzy-dev`。
> - **打包版**（`/Applications/Izzy.app`）默认绑定 `0.0.0.0:41931` 以支持开箱即用的局域网扫码配对；所有 `/api/*` 与 `/api/ws` 均强制校验 256-bit 随机 Bearer Token 或 `HttpOnly` + `SameSite=Strict` 设备 Cookie，配对码仅在打开配对弹窗时临时生效 120 秒（连续失败 5 次锁定 5 分钟）。
> - 若仅在本机使用，可设置环境变量 `IZZY_HOST=127.0.0.1` 将监听收紧为仅回环地址。
> - **Tailscale Serve 默认不自动开启**：启动时不会静默修改系统配置；如需远程访问，可在左下角「连接手机」弹窗中点击 **「开启 Tailscale」** 按需启用（或显式设置 `IZZY_DISABLE_TAILSCALE_AUTO_SERVE=0`）。

完整的安全模型与私密漏洞报告方式请查阅 [SECURITY.md](SECURITY.md)。

---

## 进阶配置

<details>
<summary><strong>展开查看全部环境变量与域名配置说明</strong></summary>

<br />

| 环境变量 | 说明 | 默认值 |
| :--- | :--- | :--- |
| `IZZY_HOME` | 本地 SQLite 数据库、Worktree、产物与附件存储根目录 | 打包版 `~/.izzy` / 开发态 `~/.izzy-dev` |
| `IZZY_HOST` | Daemon 监听地址（设 `127.0.0.1` 可禁用局域网监听） | 打包版 `0.0.0.0` / 开发态 `127.0.0.1` |
| `IZZY_PORT` | Daemon 监听端口 | 打包版 `41931` / 开发态 `41932` |
| `IZZY_DISABLE_TAILSCALE_AUTO_SERVE` | 是否禁用启动自动开启 Tailscale Serve（设 `0` 开启） | `1`（默认禁用） |
| `IZZY_CODEX_BIN` | 自定义 `codex` 可执行文件路径 | `codex` |
| `IZZY_AGY_BIN` | 自定义 `agy` 可执行文件路径 | `agy` |
| `IZZY_FFMPEG_BIN` | 自定义 `ffmpeg` 可执行文件路径（用于视频 Poster 抽帧与按需 720p 流畅版代理） | `ffmpeg` |
| `IZZY_FFPROBE_BIN` | 自定义 `ffprobe` 可执行文件路径（用于视频时长、分辨率与码率探测） | `ffprobe` |
| `IZZY_VAPID_SUBJECT` | Web Push VAPID `subject`（`mailto:...` 或 `https://...`） | `https://github.com/takeItIzzy/izzy` |
| `IZZY_LOCAL_AI_BIN` | 可选离线语音听写 worker（`ai` CLI）路径，未安装时自动隐藏 | 自动探测 `~/.local/bin/ai` |

- **外部分享域名**：如需将 HTML 产物或本地 dev server 分享给外部协作者批注，请在远程连接设置中配置自己的泛域名 `baseDomain`（例如 `share.example.com`）与 `hostPrefix`（默认 `s-`），并将通配符域名流量反向代理到本机 Daemon。未配置时分享入口保持关闭，不影响本地核心功能。
- **离线语音听写**：目前对接作者本机的私有语音 worker（探测 `LOCAL_AI_HOME/manifest.json` 与 `ai` 可执行文件）；直接克隆与安装 Izzy 时会自动隐藏该入口。

</details>

---

## 开发与贡献

```bash
pnpm check      # TypeScript 类型检查 + oxfmt + oxlint + 设计系统门禁 + 全量构建
pnpm test       # 运行 shared / web / daemon / desktop 全部单元测试
pnpm test:e2e   # 运行 Playwright 全栈端到端测试（需先执行 pnpm build）
pnpm format     # 使用 oxfmt 自动格式化 apps/web
```

工程分层与设计系统约束（L0–L3 + Q 门禁、单文件 `<= 500` 行等）详见 [AGENTS.md](AGENTS.md)；日常开发、本地狗粮与发版流程详见 [docs/releasing.md](docs/releasing.md)。

欢迎提交 Issue 和 Pull Request，尤其欢迎：
- Windows / Linux 跨平台打包与更多编解码适配（当前桌面打包脚本仅面向 macOS Apple Silicon，大图缩略图已改为跨平台 `sharp` 优先，部分降级路径与视觉输入压缩仍依赖 macOS 内置工具）；
- 更多遵循官方原生协议的 `ProviderAdapter` 接入；
- 国际化（i18n）与无障碍体验改进。

---

## 开源协议与致谢

本项目源代码基于 [MIT License](LICENSE) 开源。

预编译的 macOS Apple Silicon DMG 随包分发 [`sharp`](https://github.com/lovell/sharp)（Apache-2.0）及动态加载的 `@img/sharp-libvips-darwin-arm64`（含 `libvips` 动态库，LGPL-3.0-or-later），保留随包上游许可声明并在 `Izzy.app/Contents/Resources/daemon/THIRD-PARTY-LICENSES/` 中附带 GNU GPL-3.0 与 GNU LGPL-3.0 许可证全文。

MIT 协议仅授权使用、修改与分发源代码，**不包含** `"Izzy"` 项目名称、品牌标识及应用图标（Logo）的商标使用权；如基于本项目发布衍生产品，请使用独立的名称与品牌标识，并明确标注与本仓库的关系。

致谢以下优秀的开源项目与设计灵感：[DS-Bot](https://github.com/Fei-Craft/DS-Bot)、[Catppuccin](https://github.com/catppuccin/catppuccin)、[shadcn/ui](https://github.com/shadcn-ui/ui)、[Radix UI](https://www.radix-ui.com/)、[Hono](https://hono.dev/)、[Electron](https://www.electronjs.org/)、[Lucide](https://lucide.dev/)。
