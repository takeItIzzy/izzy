# Izzy (early draft: AI Agent Workbench) — 产品设计与可扩展架构规范

> **归档说明**：本文档为早期 v0 架构设计初稿（当时工作名为 `AI Agent Workbench`，运行数据目录后统一规范为 `~/.izzy`）。最新架构、安装方式与功能说明请以根目录 [`README.md`](../README.md) 为准。

> **文档定位**：本文档固化了产品从 MVP 到后续演进阶段的所有核心设计决策、边界取舍与技术架构规范，作为历史设计参考。

---

## 1. 产品定位、核心原则与非目标

### 1.1 产品定位
面向个人高频开发场景的轻量、高性能 **多订阅 AI Coding Agent 工作台**。当前首要服务本机 macOS 开发体验，架构上保持本地 Daemon 与 Web UI 的彻底解耦，天然兼容未来通过 Tailscale/隧道进行远程访问。

### 1.2 核心设计原则
1. **官方合规零反代**：直接复用宿主机已安装的官方 CLI 与订阅登录（`codex app-server`、`agy acp`），不逆向接口、不抓包代刷 Cookie，完全遵守厂商条款。
2. **极致响应、绝不臃肿**：
   - 无多端移动壳（iOS/Android）包袱、无重型插件运行时、无后台轮询风暴；
   - 业务全部下沉至轻量 **Node.js 本地 Daemon** 与 **纯 Web 前端（React + Vite）**；
   - **Electron 仅作 ~250 行的超薄桌面壳**，只负责宿主窗口与真正的侧边栏 `WebContentsView` 内置浏览器。
3. **Agent 友好**：纯 TypeScript pnpm Monorepo，领域类型清晰、模块边界明确，Web 端可直接通过 Playwright 自动化测试，方便指挥 Agent 高速迭代。
4. **视觉与交互风格**：**Catppuccin 卡片 + 柔和圆角风格**（支持 Latte 亮色 / Mocha 深色双主题 CSS 变量令牌体系，跟随系统或手动切换），通过画布与浮起面板的轻柔层次和微阴影区分区域，克制信息密度。

### 1.3 明确的非目标（MVP 主动裁剪）
- 不做工具审批弹窗（全会话统一 **Full Access** 模式）；
- 不做代码 Diff 对比面板；
- 不做内置 PTY 终端；
- 不做 Artifact 在线编辑（MVP 聚焦高质量多模态预览，编辑留待后续版本）；
- 不做隐式 Git Ref 快照与静默丢弃脏改动；
- 不托管宿主机以外的多账号隔离/OAuth 代理安装（直接复用宿主机 CLI 登录）。

---

## 2. 技术栈与分层架构

### 2.1 精简技术栈选型

| 层级 | 技术选型 | 关键说明 |
| :--- | :--- | :--- |
| **Monorepo & 工程化** | **pnpm workspace** + **TypeScript 5.9+** + **Vitest** + **Playwright** | 无冗余元框架，前后端共享强类型协议 |
| **共享契约 (`packages/shared`)** | TypeScript + **Zod** | 前后端统一的领域模型、WS 事件与校验 Schema |
| **本地 Daemon (`apps/daemon`)** | **Node.js 22+** + **Hono** (HTTP/WS) + **Node 内置 `node:sqlite`** | 零原生 C++ 数据库编译依赖；启动 < 200ms；原生支持 HTTP `Range` 视频流 |
| **Web 前端 (`apps/web`)** | **React 19** + **Vite** + **Tailwind CSS 4** + **Zustand** + **Lucide Icons** | 高速渲染、扁平样式令牌、DOM 原生能力支撑预览/选区/画布 |
| **多模态渲染** | `react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex` + `shiki` + `mermaid` | GFM 表格、语法高亮、流程图、数学公式、沙箱 HTML、原生图片/视频 |
| **超薄桌面壳 (`apps/desktop`)** | **Electron**（主进程严格限制在 ~250 LOC） | 拉起/连接 Daemon、创建主窗、托管右侧 `WebContentsView` 真 Chromium 浏览器（开放 CDP） |

### 2.2 三层解耦架构图

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                    Electron 薄壳 (apps/desktop, ~250 LOC)                │
│  ┌────────────────────────────────────┐ ┌────────────────────────────┐  │
│  │ 主渲染窗口 (apps/web, React + Vite) │ │ 侧边栏 WebContentsView      │  │
│  │  · 对话流 / 媒体预览 / Artifacts    │ │ · 真 Chromium 内核          │  │
│  │  · 未来: 顶栏Tabs / 侧边评论 / 画布  │ │ · 无 X-Frame-Options 限制   │  │
│  │                                    │ │ · 原生 DevTools + CDP 预留  │  │
│  └─────────────────┬──────────────────┘ └────────────────────────────┘  │
└────────────────────┼────────────────────────────────────────────────────┘
                     │ HTTP (文件/视频 Range/资产) + WebSocket (流式事件)
                     │   ↑ 未来远程访问：直接经 Tailscale + Token 复用
┌────────────────────▼────────────────────────────────────────────────────┐
│                    Local Daemon (apps/daemon, Node.js)                   │
│                                                                          │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐ │
│  │ Workspace &  │  │  Canonical   │  │   Artifact   │  │ Local MCP    │ │
│  │   Worktree   │  │   Session    │  │    Store     │  │   Bridge     │ │
│  │   Manager    │  │  Orchestrator│  │ (捕获+快照)   │  │(跨会话/工具)  │ │
│  │ (15 LRU/Git) │  │ (Turn/Event) │  │              │  │              │ │
│  └──────┬───────┘  └──────┬───────┘  └──────────────┘  └──────┬───────┘ │
│         │                 │   Unified ProviderAdapter         │         │
│         │        ┌────────┴───────────────┐                   │         │
│         │        ▼                        ▼                   │         │
│         │  ┌───────────────┐      ┌───────────────┐           │         │
│         │  │ CodexAdapter  │      │AntigravityAdpt│◄──────────┘         │
│         │  │codex app-srv  │      │   agy acp     │                     │
│         │  └───────────────┘      └───────────────┘                     │
│         ▼                                                                │
│  [ SQLite (node:sqlite): workspaces / sessions / turns / turn_items /    │
│    artifacts / (预留: comment_anchors / workflows / workflow_runs) ]      │
└──────────────────────────────────────────────────────────────────────────┘
```

### 2.3 目录结构约定

```text
.
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── AGENTS.md
├── docs/
│   ├── DESIGN.md
│   ├── design-system.md
│   └── shadcn-overrides.md
├── packages/
│   └── shared/              # 前后端共享领域类型、WS 协议与 Zod Schema
└── apps/
    ├── web/                 # React 19 + Vite + Tailwind 4 + L0-L3+Q 设计系统前端工作台
    │   ├── src/
    │   │   ├── styles/      # L0: globals.css / tokens.css (Catppuccin Latte & Mocha + Lavender) / base.css
    │   │   ├── components/  # L1: ui/ (shadcn radix-nova) & L2: layout/ + patterns/
    │   │   ├── features/    # L3: workspaces/ chat/ artifacts/ browser/
    │   │   ├── store/       # Zustand 状态切片与工作区/Worktree/流策略
    │   │   ├── lib/         # 工具函数（attachments, pickDirectory, cn）
    │   │   └── mock/        # Phase 0 种子数据与模型注册表
    │   └── scripts/         # Q: 设计系统守卫（style-policy / dialog-lifecycle AST / check-design-system）
    ├── daemon/              # (M1) 本地核心守护进程（HTTP/WS + SQLite + Git + Provider + MCP）
    └── desktop/             # (M4) 超薄 Electron 壳（主窗口 + WebContentsView 侧边浏览器）
```

---

## 3. 官方 Provider 接入契约

### 3.1 统一适配器接口 (`ProviderAdapter`)
上层编排与前端 UI 不直接写死 `if (provider === ...)` 分支，统一通过 `ProviderAdapter` 屏蔽协议差异：

```ts
interface ProviderAdapter {
  readonly id: 'codex' | 'antigravity';
  readonly capabilities: {
    nativeFork: boolean;               // codex: true, antigravity: false
    nativeSystemPromptAppend: boolean; // antigravity: true
    mcpInjection: boolean;             // codex: true, antigravity: true
  };
  listModels(): Promise<ModelDescriptor[]>;       // 含 thinking / reasoning 档位
  openSession(opts: OpenSessionOptions): Promise<ProviderSessionHandle>;
  sendTurn(handle, input: { text: string; attachments?: Attachment[] }): AsyncIterable<CanonicalEvent>; // 图片走原生多模态；其他文件由 Daemon 落盘至 ~/.izzy/attachments/<workspaceId>/<turnId>/ 后以本地路径引用交给 Agent 读取
  interruptTurn(handle): Promise<void>;
  forkSession?(handle, atTurnSeq: number): Promise<ProviderSessionHandle>;
  closeSession(handle): Promise<void>;
}
```

### 3.2 ChatGPT (`codex`) 接入规范
- **通信方式**：拉起宿主机 `codex app-server`（JSON-RPC over stdio），继承用户本机 `codex login` 凭据（`~/.codex/auth.json` 或 `CODEX_HOME`）。
- **诚实客户端标识**：握手 `clientInfo` 如实声明本工作台自身名称与版本，绝不伪造官方一等客户端标识或绕过源头校验。
- **Full Access**：`approvalPolicy: "never"` + full-access 沙箱（侧边会话除外，见第 6.4 节）。
- **模型与思考强度**：发现全量可用 GPT / Codex / o 系列模型及 `Reasoning Effort`（Low / Medium / High / Extra High 等），目录缓存于 SQLite。
- **原生能力**：支持原生 `thread/fork` 实现零成本分叉与 Prompt Cache 复用；通过 `codex` MCP 配置注入本地 MCP Bridge。

### 3.3 Antigravity (`agy`) 接入规范
- **通信方式**：拉起宿主机 `agy acp`（`@agentclientprotocol/sdk` over stdio），复用用户终端登录态。
- **合规边界（官方原始 Runtime）**：个人订阅登录（`oauth-personal`）下，由 `agy` 自身全权维护其运行时、对话历史、身份与原生工具；禁止将其作为无状态后端、禁止在个人订阅下向其注入/重放外部会话的完整对话历史。
- **Full Access**：自动批准常规工具执行请求，同时遵守 `agy` 自身安全策略（侧边会话除外，见第 6.4 节）。
- **模型与思考强度**：通过 ACP session 初始化/配置发现账号下全量模型（Gemini / Claude / GPT 等）与 `Thinking Level` 选项并缓存于 SQLite。
- **系统提示**：通过 ACP metadata `antigravity.systemPrompt.append` 追加工作区/会话必要上下文。

### 3.4 会话 Provider 锁定与跨订阅合规边界
1. **发起前自由选择，发起后锁定 Provider**：
   - 会话未发送第一条消息前，可在 ChatGPT（`codex`）与 Antigravity（`agy`）所有可用模型间任选。
   - **第一条消息发出后，本会话即锁定所属 Provider**：中途只允许在同一 Provider 内切换模型与思考强度（Codex 内切 GPT 各型号；Antigravity 内自由切换 Gemini / Claude / GPT），全部通过官方原生会话句柄完成，零历史重放。
2. **跨订阅协作走「显式交接（Handoff）」**：
   - 严禁在个人订阅下自动重放另一家 Provider 的全量对话记录；
   - 跨订阅接力（同工作区多 Tab、跨订阅规划/执行、工作流节点）统一走**新建目标 Provider 会话 + 显式传递工作区文件 / Artifacts 路径与简短任务指令**。
3. **API Key 留口**：若未来增加按量付费的平台 API Key 模式，需要外层全控历史跨模型无缝切换的能力仅对该模式开放，不触碰个人订阅额度。

---

## 4. MVP 核心功能规格

### 4.1 布局与视觉
- **三层核心概念（`WorkDirectory 1 : N Workspace 1 : N Session`）**：
  - **工作目录（Directory）**：真实文件系统目录（Git 仓库或普通目录）；可添加到侧边栏或从侧边栏移除（仅移除分组不删物理文件）；无目录工作区归于「临时项目」组。
  - **工作区（Workspace）**：侧边栏中的一项，逻辑 Agent 工作空间（无真实文件系统映射），最多绑定 1 个工作目录（或无目录），内部共享 `0..1` 个 worktree（Git 仓库）或直连普通目录 / 隐藏 `scratch` 沙盒、共享 Artifacts、统一归档/恢复；标题为任务名（草稿默认「新工作区」，首轮发送后自动按首条 Prompt 命名，支持手动重命名）。
  - **会话（Session）**：同一工作区内的多个 Agent 会话（未来顶栏多 Tab），共享工作区的 worktree/目录与 Artifacts，并可通过本地 MCP Bridge 流畅通信。
- **三栏扁平结构**：
  - **左侧边栏**：顶部添加工作目录入口与全局 `+ 新建`（默认继承当前工作区所属目录）；活跃工作区按可折叠**工作目录**分组展示（每个目录分组右侧带快捷 `+` 按钮立即在该目录下创建工作区，空目录分组保留在侧边栏直到手动移除）外加「临时项目」分组；底部为统一可折叠「已归档」区域（每项标注所属目录名）；底栏提供全局 `Worktrees X / 15` 额度状态与亮/暗主题切换。
  - **中央主区**：顶部工作区上下文栏（目录名 / 可单击重命名工作区标题、可一键复制的 `ses_xxxx`、离头 HEAD hash、`[归档]`/`[恢复]` 操作、右侧抽屉切换器）+ 消息流（折叠工具过程、内嵌预览）+ 底部输入区（模型/思考强度选择、首轮发送前内联目录/`临时项目`选择器、首轮发送后锁定目录与 Provider、粘贴/拖拽或选择任意文件附件（图片走原生多模态视觉，其他文件落盘后以本地路径引用交由 Agent 读取）、发送/停止按钮）。
  - **右侧抽屉（可拖拽调节宽度 + 一键切换/收起）**：双模式切换——**`Artifacts`** 面板（列表 + 全尺寸多模态预览）与 **`内置浏览器`** 面板（地址栏、前进/后退/刷新、DevTools 开关、`WebContentsView`）。
- **MVP 多 Tab 显隐策略**：底层已采用 `Workspace 1:N Session` 结构，MVP UI 先隐藏主区顶栏多对话 Tab 栏，默认 1 个工作区展示 1 个主对话。

### 4.2 工作区创建与 Worktree 生命周期（重点边界）
1. **延迟创建与默认继承（无创建表单）**：
   - 点击顶部 `+ 新建`（继承当前工作区目录）或某个工作目录分组右侧 `+` 时，立即无弹窗创建草稿工作区（`title = '新工作区'`，`worktree_state = 'none'`，不计入全局 15 个 Worktree 上限）。
   - 在发出第 1 条消息前，可通过输入栏内联选择器切换绑定目录或改为无目录「临时项目」；**第 1 条消息发出时**锁定绑定目录与 Provider，自动按首条 Prompt 为「新工作区」命名，并在绑定 Git 目录时延迟执行 worktree 创建。
2. **工作目录类型与执行隔离**：
   - **Git 仓库目录（`kind = 'git'`）**：解析 `repoRoot` 与默认分支（优先 `origin/HEAD`，兜底本地 `main` / `master`）；首轮发送时在 `~/.izzy/worktrees/<repo-slug>-<shortId>` 执行 `git worktree add --detach <path> <defaultRef>`，并记录 `repo_root`、`default_ref`、`head_commit_sha`、`last_used_at`。
   - **普通非 Git 目录（`kind = 'dir'`）**：工作区内会话直接在该真实目录中活动，不创建 worktree，不计入 15 上限。
   - **无目录临时项目（`kind = 'scratch'`）**：自动分配隐藏沙盒目录 `~/.izzy/scratch/<workspaceId>`，标记 `worktree_state = 'none'`，不创建 Git worktree，归档时保留其产出的 Artifacts 快照。
3. **全局 15 个 Worktree 上限与 LRU 淘汰（策略 B：不做隐式快照）**：
   - 统计全局活跃 `worktree_state = 'active'` 的数量，上限 **15**；
   - 当新建或恢复归档需要新增 worktree 且当前已达 15 时，按 `last_used_at` 升序扫描待淘汰候选：
     - **脏状态检测**：执行 `git status --porcelain` 检查未提交修改/未跟踪文件，并检查离头 `HEAD` 是否存在未挂载到任何分支/tag 的孤立提交；
     - **优先淘汰最久未使用的干净（clean）worktree**：记录 `head_commit_sha` → 执行 `git worktree remove` → 将该工作区标记为 `worktree_state = 'evicted'`（工作区仍在活跃列表，下次打开并激活时按 `head_commit_sha` 自动重建 worktree）；
     - **全部 15 个均处于脏状态时**：绝不静默删除，弹窗阻断并列出最旧脏工作区，让用户选择先去提交或显式确认丢弃改动。
4. **归档与恢复**：
   - **归档**：
     - 对有活跃 worktree 的 Git 工作区先做脏检查：干净则记录 `head_commit_sha` 后直接清理 worktree（`worktree_state = 'cleaned'`）；脏则弹窗显示变动文件列表，由用户选择「取消（去提交）」或「确认丢弃改动并归档（`--force`）」；
     - 归档前确保工作区下所有 Artifacts 已完成本地持久化快照；
     - 归档后工作区进入 `status = 'archived'`，只读可浏览全部历史消息、工具调用与所有 Artifacts 预览，禁止发送新消息。
   - **取消归档**：
     - 若为 Git 工作区，同步执行 `git worktree add --detach <path> <head_commit_sha>` 重建 worktree（若原提交已被 GC 清理则回退到 `default_ref` 并提示）；
     - 恢复进入活跃列表，立即可继续发送消息；若此时活跃 worktree 数达到 15，触发上述 LRU 规则。

### 4.3 Artifacts 捕获与预览矩阵
- **Artifact 边界**：聚焦 Agent 产出的**独立交付物文件**（Markdown 文档、HTML 原型/页面、图片、视频），含 Antigravity 写入 `brain/` 的产物、工具写入的产物文件、以及本地 MCP 工具 `register_artifact` 显式注册的产物；不与普通业务源码修改混为一谈。
- **永久可读机制**：产物注册时及工作区归档清理 worktree 前，同步将产物文件及相对依赖拷贝至 `~/.izzy/artifacts/<workspaceId>/<artifactId>/`（记录 `snapshot_path`）。即使 worktree 被删除或被 LRU 淘汰，消息流与 Artifacts 面板中的图文音视频和 HTML 依然可零延迟预览。
- **MVP 预览矩阵（消息内嵌卡片 + 右侧 Artifacts 抽屉共用渲染层）**：
  - **Markdown**：GFM 表格、Shiki 语法高亮代码块（带一键复制）、Mermaid 图表实时渲染、KaTeX 数学公式。
  - **HTML**：受控 `<iframe sandbox="allow-scripts">` 实时渲染，支持「预览 / 源码 / 视口切换 / 在内置浏览器打开」。
  - **图片**：高清内嵌展示 + 点击弹出灯箱缩放。
  - **视频**：原生 HTML5 `<video>`，Daemon 提供 HTTP `Range` 流式断点加载，确保进度条拖拽丝滑。
- **MVP 暂不做在线编辑**（为未来 CodeMirror 6 / 富文本编辑预留视图槽位）。

### 4.4 侧边栏内置浏览器（MVP 即带薄 Electron 壳）
- 使用 Electron **`WebContentsView`** 停靠在右侧栏浏览器面板占位区；
- 提供基础导航栏（`←`、`→`、`↻`、可编辑 URL 栏、DevTools 开关）；
- React 层通过 `ResizeObserver` 同步占位矩形坐标与显隐状态给 Electron 主进程（当全局 Modal/Lightbox 打开或面板折叠/切换至 Artifacts 时，自动隐藏 `WebContentsView` 防止原生层遮挡 DOM）；
- 开启可控本地 CDP 调试端口，为未来工作流中的“真实环境回归测试 Agent”预留浏览器操控入口。

---

## 5. 规范化数据模型（SQLite `node:sqlite`）

核心原则：**Daemon 持有全部会话与产物的规范化真相（Canonical Store）**，底层 CLI 的 `provider_session_id` 仅是可重建/可唤醒的执行句柄。

```sql
-- 1. 工作目录（侧边栏目录分组；可添加与移除，不删物理目录）
CREATE TABLE directories (
  id                TEXT PRIMARY KEY,    -- dir_<shortId>
  name              TEXT NOT NULL,
  path              TEXT NOT NULL UNIQUE,
  kind              TEXT NOT NULL,       -- 'git' | 'dir'
  repo_root         TEXT,
  default_ref       TEXT,                -- 如 origin/main
  collapsed         INTEGER NOT NULL DEFAULT 0,
  created_at        INTEGER NOT NULL
);

-- 2. 工作区（逻辑工作空间；归属 0..1 目录，托管 0..1 Worktree 与统一归档状态）
CREATE TABLE workspaces (
  id                TEXT PRIMARY KEY,    -- ws_<shortId>
  directory_id      TEXT REFERENCES directories(id), -- NULL 表示无目录临时项目
  title             TEXT NOT NULL,
  kind              TEXT NOT NULL,       -- 'git' | 'dir' | 'scratch'
  status            TEXT NOT NULL,       -- 'active' | 'archived'
  source_path       TEXT NOT NULL,       -- 原始目录或 scratch 目录
  repo_root         TEXT,
  default_ref       TEXT,                -- 如 origin/main
  worktree_path     TEXT,
  worktree_state    TEXT NOT NULL,       -- 'none' | 'active' | 'cleaned' | 'evicted'
  head_commit_sha   TEXT,                -- 归档/淘汰前记录的 HEAD，用于同步恢复
  last_used_at      INTEGER NOT NULL,
  created_at        INTEGER NOT NULL,
  archived_at       INTEGER
);

-- 3. 会话（MVP 1:1 映射工作区；未来顶栏 Tab / 侧边会话 / 规划器 / 工作流节点全复用）
CREATE TABLE sessions (
  id                   TEXT PRIMARY KEY, -- 产品全局短 ID: ses_<8chars>
  workspace_id         TEXT NOT NULL REFERENCES workspaces(id),
  kind                 TEXT NOT NULL,    -- 'primary' | 'side' | 'workflow_node'
  title                TEXT NOT NULL,
  provider             TEXT NOT NULL,    -- 'codex' | 'antigravity' | 'paired'
  model_id             TEXT NOT NULL,
  thinking_level       TEXT,
  provider_session_id  TEXT,             -- codex threadId / agy sessionId
  parent_session_id    TEXT,             -- 分叉/侧边会话的父会话 ID
  fork_from_turn_id    TEXT,             -- 从哪一轮分叉
  anchor_id            TEXT,             -- 侧边会话绑定的文本选区锚点 ID
  workflow_node_run_id TEXT,             -- 关联的工作流节点执行 ID
  status               TEXT NOT NULL,    -- 'idle' | 'running' | 'error'
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
);

-- 4. 轮次（支撑 Stop、回溯、按轮次分叉）
CREATE TABLE turns (
  id                TEXT PRIMARY KEY,
  session_id        TEXT NOT NULL REFERENCES sessions(id),
  seq               INTEGER NOT NULL,
  user_text         TEXT NOT NULL,
  user_attachments  TEXT,                -- JSON: 文件附件元信息与落盘路径（图片 + 任意文件）
  status            TEXT NOT NULL,       -- 'running' | 'completed' | 'interrupted' | 'failed'
  git_head_after    TEXT,                -- 轮次结束时记录的 HEAD（用于精准分叉）
  created_at        INTEGER NOT NULL,
  completed_at      INTEGER
);

-- 5. 规范化时间线条目（前后端统一格式，与 Provider 解耦）
CREATE TABLE turn_items (
  id                TEXT PRIMARY KEY,
  turn_id           TEXT NOT NULL REFERENCES turns(id),
  seq               INTEGER NOT NULL,
  type              TEXT NOT NULL,       -- 'assistant_text' | 'reasoning' | 'tool_call' | 'artifact_ref' | 'error'
  payload_json      TEXT NOT NULL,
  created_at        INTEGER NOT NULL
);

-- 6. 产物表（支持活跃期实时读取与归档后永久快照预览）
CREATE TABLE artifacts (
  id                TEXT PRIMARY KEY,    -- art_<shortId>
  workspace_id      TEXT NOT NULL REFERENCES workspaces(id),
  session_id        TEXT NOT NULL REFERENCES sessions(id),
  turn_id           TEXT,
  kind              TEXT NOT NULL,       -- 'markdown' | 'html' | 'image' | 'video' | 'other'
  title             TEXT NOT NULL,
  source_path       TEXT,
  snapshot_path     TEXT NOT NULL,
  mime_type         TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);
```

### 预留扩展表（Phase 2+ 按需启用，不改上述 6 张核心表）
- `comment_anchors (id, workspace_id, target_type, target_id, turn_id, quote, prefix, suffix, char_range_json, comment_text, status, created_at)`：支撑跨订阅划词批注与侧边会话。
- `workflows (id, name, description, graph_json, version, created_at, updated_at)`：声明式工作流图谱定义。
- `workflow_runs (id, workspace_id, workflow_id, status, current_node_id, created_at, completed_at)` & `workflow_node_runs (id, run_id, node_id, session_id, iteration, status, input_artifact_ids_json, output_artifact_ids_json, summary_text)`：工作流执行状态与节点产物交接账本。

---

## 6. 未来 5 项核心扩展架构设计

### 6.1 工作区多对话 Tab
- 架构遵循 **`1 Directory : N Workspaces`**、**`1 Workspace : 0..1 Directory / 0..1 Worktree`**、**`1 Workspace : N Sessions`**。
- 同一工作区内用户在顶部 Tab 栏开启的多个对话、编排子会话、工作流节点会话均共享同一个 `worktree_path` 与 `artifacts` 池；归档/恢复仍以 Workspace 为原子单位。

### 6.2 跨订阅方案编排（规划器 + 执行器）
- 新增 `PairedOrchestratorSession`（`provider = 'paired'`）：在**同一条主对话流**中，由 Daemon 同时管理两个官方 CLI 子进程（例如 `agy` 规划器 + `codex` 执行器），共享同一 `worktree_path`。
- 通过向两个子进程注入 Local MCP Bridge 工具（`handoff_to_executor(plan_artifact_id, summary)` / `report_to_planner(result_summary)`）在后台接力循环；前端在同一主对话流内清晰标注每段思考与执行归属的模型角色，无需用户在多个窗口间来回复制。

### 6.3 灵活的可视化工作流
- **图谱模型**：采用声明式 JSON/YAML 图谱（支持 3 类核心要素：**人机交互节点** [如聊方案定稿写文档]、**Agent 自主节点** [如照文档实现 / Reviewer / 真实环境回归测试]、**有界循环边** [如 Reviewer ↔ 实现者最多 5 轮收敛]）。
- **“不限制 Agent 能力”的秘诀**：工作流引擎只负责**节点调度、边界交付契约与循环计数**，节点内部依然是一个完整的官方 Agent 会话（拥有全套文件读写、Terminal、内置浏览器/CDP、MCP 能力），只是系统提示词注入了本节点的“目标描述 + 交付物要求”。
- **干净上下文传递（已确认原则）**：节点与节点之间**严格只传递上一节点的 `output_artifact_ids` + 结构化 `summary_text`**，绝不把前序节点的整段冗余对话历史灌入下一节点。
- **Agent 对话创建与可视化**：向常规 Agent 注入工作流图谱读写 MCP 工具，用户通过与 Agent 对话即可创建/修改工作流 JSON；前端结合 **React Flow** 实时可视化渲染图谱，点击任意节点即可直接展开查看该节点的执行会话与产出 Artifacts。

### 6.4 侧边会话与评论（双订阅通用）
- **渐进模型（`CommentAnchor`）**：
  1. 在任意 Agent 回复或 Artifact 文本划选创建批注：先以零 Agent 开销存为待提交评论（支持积攒多条后**一键打包回传主会话**让主 Agent 修改）。
  2. 需要局部追问时，懒创建 `kind = 'side'` 的独立 `Session`（可选 ChatGPT 或 Antigravity），讨论得出结论后同样支持**一键回传主会话**。
- **双订阅上下文策略**：
  - 主/侧均为 Codex：调用原生 `thread/fork`（完整继承上下文且命中 Prompt Cache）；
  - 涉及 Antigravity 或跨订阅：不重放主会话全量对话历史，仅把**用户划选的局部引用片段 + 所在文件/Artifact 指针 + 提问**作为一条正常独立问题发给新建的 `agy acp` / `codex` 会话。
- **运行时硬限制 + 升级出口（绝不破坏同 Worktree 文件）**：
  - Codex 侧边会话强制 `sandbox: "read-only"`；
  - Antigravity 侧边会话在 ACP 权限拦截层仅放行只读工具（阻断写文件与修改类 Shell）；
  - 提供**「转为正式分叉会话」**按钮，需要它直接改代码时一键升级为带 Full Access 的独立分叉会话。

### 6.5 任意轮次分叉（同 Worktree / 新 Worktree）
- 每一轮次结束时在 `turns.git_head_after` 记录当前 Worktree 的 Git `HEAD` SHA。
- **在当前 Worktree 分叉**：Codex 同源直接调用原生 `thread/fork`；Antigravity（无原生 fork）或新建 Worktree 分叉则在目标起点开启新会话，附带当前 Worktree 状态、相关 Artifacts 路径及简短目标摘要（不向 `agy` 个人订阅重放整段原始对话历史）。
- **分叉到新 Worktree**：新建一个 `Workspace`（从目标轮次的 `git_head_after` 拉出新离头 worktree，纳入全局 15 个 Worktree 池与 LRU 规则），再初始化分叉会话。

### 6.6 跨会话通信总线（产品 `session_id` + Local MCP Bridge）
- **统一寻址 ID**：对外展示、复制与通信全部使用产品全局短 ID **`ses_<shortId>`**（内部映射到 `provider` + `provider_session_id`）。支持读取已归档会话，支持懒唤醒已回收子进程的活跃会话。
- **通信通道**：Daemon 启动每个 CLI 会话时自动注入本地 MCP 服务地址与绑定了 `caller_session_id` 的临时 Bearer Token，提供 3 个极简原语：
  1. `list_sessions(scope?)`：查询当前工作区或全局会话状态与标题；
  2. `read_session(session_id, opts?)`：直查 SQLite 历史与 Artifacts（零 CLI 进程开销，支持读已归档会话）；
  3. `send_to_session(session_id, message, { mode: 'wait' | 'async', timeout_sec? })`：
     - 目标休眠则自动唤醒并 resume，目标忙碌则进入有序队列；
     - `wait`（同 Worktree 串行交棒默认）等待对方本轮结束返回回复与新 Artifacts；
     - `async` 立即返回并在对方完成后自动回推唤醒调用方。
- **护栏**：路由表检测 `A wait B` 同时 `B wait A` 同步环路直接报错打破死锁；单次人工输入触发的跨会话自动互发设跳数上限（如默认 6 跳，工作流按节点配置），防止无限互发耗尽额度。

---

## 7. 实施路线图

- **Phase 0（已完成 — 工程化设计系统基线）**：完成 UI/UX 精调并将原独立原型迁移至正式 `packages/shared` + `apps/web` Monorepo 骨架，建立基于 Catppuccin Latte/Mocha + Lavender、卡片柔和圆角风格、L0–L3 分层与 Q 级自动化质量门禁（`docs/design-system.md`、`AGENTS.md`）。
- **Phase 1（M1 — Daemon 核心）**：`node:sqlite` 持久化、`WorktreeManager`（15 上限 LRU + 脏检查）、`CodexAdapter`（`codex app-server`）与 `AntigravityAdapter`（`agy acp`）、Local MCP Bridge。
- **Phase 2（M2 — 联调 Web 工作台）**：将 Demo 的 mock store 替换为 Daemon HTTP + WebSocket 实时订阅，真模型流式对话、模型/思考强度发现、Stop 中断、任意文件/图片粘贴拖拽上传。
- **Phase 3（M3 — 真实 Artifacts & 媒体服务）**：Daemon 产物捕获、归档前持久化快照、HTTP `Range` 视频流端点。
- **Phase 4（M4 — 超薄 Electron 壳）**：~250 行 Electron 主进程封装 Daemon 启停、主窗口与右侧 `WebContentsView` 真浏览器 + CDP 接口。
- **Phase 5（V1.x — 五大扩展落地）**：工作区多 Tab → 侧边会话与划词评论 → 任意轮次分叉 → 跨订阅规划/执行编排 → React Flow 可视化工作流。
