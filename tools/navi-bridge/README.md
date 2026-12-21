# P5 Navi Local Bridge (`agy` + `codex` + 可选 `t3`)

零外部依赖的本机私有流式网关，把你本机已登录的 **`agy` CLI**（Gemini 4 Neon / Carbon / Hydrogen / Claude）、**`codex` CLI**（GPT）以及可选的官方 **`t3 thread` CLI**（绝不依赖 T3 内部私有 WebSocket RPC）桥接为标准 OpenAI 兼容 SSE 接口，供 P5 Phone 的「Navi 接口」直接切换使用。

## 启动

```bash
node tools/navi-bridge/server.mjs
```

首次启动会自动生成个人私有令牌并写入 `~/.config/p5-navi-bridge/token`（权限 `0600`，不进仓库）。

## 在 P5 Phone 中填入

打开 **状态 → 设置 → Navi 接口 → `+ 新增`**：
- **接口类型**：OpenAI 兼容
- **接口地址**：`http://<你的 Mac 局域网 IP>:8790/v1`（本机浏览器可填 `http://127.0.0.1:8790/v1`）
- **API 密钥**：填入 `~/.config/p5-navi-bridge/token` 中的令牌
- 点击 **拉取模型列表**，即可在 `agy/*`、`codex/*` 与 `t3/*` 之间自由切换（原有 `agy/`、`codex/` 与默认模型保持完全兼容）。

## 可选 `t3` 后端模式

当本机存在可执行的 `t3` CLI 且 `NAVI_BRIDGE_T3_PROJECT` 目录存在时，`t3` 模式自动启用；也可通过环境变量显式开关或配置：

- **可用模型**：`t3/default`（新建线程时沿用项目默认模型，复用已有线程时保留该线程当前模型）或 `t3/<provider>/<model>`（默认暴露 `t3/antigravity/gemini-4-hydrogen`、`t3/antigravity/gemini-4-neon`、`t3/codex/gpt-6.2-sol`、`t3/claudeAgent/claude-sonnet-5-5`）。
- **常用环境变量**：
  - `NAVI_BRIDGE_ONLY_T3`：`1` 时启用纯 T3 模式（仅暴露 `t3/*` 模型，默认模型切为 `t3/default`，拒绝 `agy/*` 与 `codex/*` 请求）
  - `NAVI_BRIDGE_DEFAULT_MODEL`：可选，默认模型（纯 T3 模式下默认 `t3/default`，否则保持 `agy/gemini-4-hydrogen-medium`）
  - `NAVI_BRIDGE_T3_DEFAULT_PROVIDER` / `NAVI_BRIDGE_T3_DEFAULT_MODEL` / `NAVI_BRIDGE_T3_DEFAULT_OPTIONS`：可选，当 T3 项目未设置默认模型时为 `t3/default` 新建线程提供回退（`install-launchd.sh` 默认 `antigravity` / `gemini-helium` / `thought_level=medium`，可传空字符串关闭）
  - `NAVI_BRIDGE_T3_SLIM_PROMPT`：`1`（默认）时自动精简 P5 Phone 系统提示词，只透传 `[此刻状态]` 时间与天气（固定人设与 `p5-navi` 速查放在 `~/p5-navi-workspace/AGENTS.md`）
  - `NAVI_BRIDGE_T3_ENABLED`：`auto`（默认）/ `1` / `0`
  - `NAVI_BRIDGE_T3_PROJECT`：目标 T3 项目目录（默认 `~/p5-navi-workspace`）
  - `NAVI_BRIDGE_T3_THREAD_ID`：可选，固定转发到指定线程 ID（设置后拒绝不匹配的 `X-T3-Thread-Id`）
  - `NAVI_BRIDGE_T3_BASE_DIR`：可选，透传给 `t3 thread --base-dir`
  - `NAVI_BRIDGE_T3_STATE_FILE`：可选，会话→线程映射持久化文件（默认 `~/.config/p5-navi-bridge/t3-threads.json`）
  - `NAVI_BRIDGE_T3_TIMEOUT_MS`：可选，单次 CLI 调用或新线程等待超时毫秒数（默认 `110000`，范围 `5000`~`600000`；排队等待时间不计入）
  - `NAVI_BRIDGE_T3_MODELS`：可选，逗号分隔的自定义模型列表
  - `NAVI_BRIDGE_T3_CONTACTS_FILE`：可选，通讯录持久化文件（默认 `~/.config/p5-navi-bridge/contacts.json`）
  - `NAVI_BRIDGE_T3_BROWSE_ROOTS`：可选，逗号分隔的目录浏览器白名单根目录（默认 `~/workspace,~`）
  - `NAVI_BRIDGE_ENV_NAME`：可选，UI 展示的本机环境名（默认主机名）
  - `NAVI_BRIDGE_T3_OPTIONS`：可选，逗号分隔的 `id=value` 模型参数（仅在指定 `provider` 与 `model` 时透传）
  - `T3_BIN`：可选，自定义 `t3` 可执行文件路径
- **通讯录与线程同步接口**（均需 Bearer 鉴权）：
  - `GET / POST / PATCH / DELETE /v1/t3/contacts`：多项目好友管理（内置置顶 `futaba` 不可删除，新增自动执行 `t3 project add`）
  - `GET /v1/t3/fs?path=...` & `POST /v1/t3/fs/mkdir`：白名单目录浏览与新建文件夹（校验 `realpath` 防逃逸）
  - `GET /v1/t3/threads?contactId=...` & `GET /v1/t3/threads/:threadId?contactId=...&messages=50`：拉取并校验归属对应项目的真实 T3 线程与消息（含 `latestRunId`/`activeRunId`/`pendingRequestCount`）
  - `POST /v1/t3/send`：异步派发消息（调用不带 `--wait` 的 `t3 thread start/send`，约 200~400ms 立即返回 `{ threadId, runId, status: "running" }`，彻底规避长任务 HTTP 超时与 iOS 锁屏断连）
  - `GET /v1/t3/skills?contactId=...`：扫描项目与本机全局 `SKILL.md` 元信息，为 SNS `/` 技能补全提供列表
- **可选请求头**（或同名请求体字段）：
  - `X-T3-Contact-Id`（`t3_contact_id`）：指定好友 ID（切换项目目录与是否启用 Navi 精简模式）
  - `X-T3-Thread-Id`（`t3_thread_id`）：显式指定已有线程 ID（必须属于对应好友项目，否则返回 `403`）
  - `X-Navi-Session`（`user`）：会话键，用于持久化复用同一 T3 线程（默认 `default`；P5 Phone 前端现已按对话自动传入 `activeThread.id`）
  - `X-T3-New-Thread: 1`（`t3_new_thread: true`）：强制为当前会话开启新线程
  - 非流式成功响应会返回 `X-T3-Thread-Id` 响应头，便于客户端记录复用。
- **并发与超时说明**：创建会话时按会话锁串行化并先持久化 `threadId` 再等待回复（避免超时/断开留下未映射线程），`configure` / `send` / 轮询按解析后的 `threadId` 锁串行化；官方 `t3 thread` CLI 暂无 `interrupt` 子命令，客户端断开或超时时桥接层会终止本地等待进程组（`SIGTERM` + `SIGKILL` 兜底），远端已在运行的 T3 回合会自然结束，后续 `send` 自动排入下一轮。
- **向后兼容**：未设置 `NAVI_BRIDGE_ONLY_T3=1` 时，`agy/` 与 `codex/` 保持原有 CLI 参数、默认模型与提示词构建；新的非空 `messages` 校验仅作用于 `t3` 路由。

## 方案 A：Mac `launchd` 后台自启 + Tailscale Funnel + iPhone 零手填预置

1. **安装本机 `launchd` 后台服务（仅监听 `127.0.0.1:8790`、纯 T3 模式）**：
   ```bash
   ./tools/navi-bridge/install-launchd.sh
   ```
   服务名 `com.p5phone.navi-bridge`，日志位于 `~/Library/Logs/p5-navi-bridge.{log,err.log}`。
2. **用 Tailscale Funnel 暴露固定 HTTPS 地址**（手机端无需安装或开启 Tailscale）：
   ```bash
   tailscale funnel --bg --yes 8790
   tailscale funnel status
   ```
   首次使用可能需在 Tailscale 后台开启 HTTPS Certificates 与 Funnel ACL。
3. **本机私有预置文件（已 gitignore，绝不入库）**：
   在 `ios/navi-preset.local.json`（权限 `0600`）填入：
   ```json
   {
     "id": "t3-navi-local",
     "name": "Navi (T3)",
     "provider": "openai",
     "baseUrl": "https://<your-funnel-host>/v1",
     "model": "t3/default",
     "cachedModels": ["t3/default"],
     "apiKey": "<token-from-~/.config/p5-navi-bridge/token>",
     "activate": true
   }
   ```
   Xcode 构建时，`ios/scripts/sync-web.sh` 会将该文件仅复制到 `P5Phone.app/navi-preset.local.json`（不在 `WebApp/` 内），App 首次启动自动导入并写入 iOS Keychain。

> 仅限个人私有单设备使用；如需出门 5G 远程连接，请配合 Tailscale 或自有 HTTPS 反代使用，勿将裸 HTTP 端口直接暴露到公网。
