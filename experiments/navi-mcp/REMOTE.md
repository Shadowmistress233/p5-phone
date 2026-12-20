# 远程部署与 ChatGPT Dots / iOS 原生壳联调

仅供个人在独立 HTTPS 子域名自用。使用 Node.js 24 内置 SQLite（`NAVI_DB_FILE`）持久化全部数据、OAuth 令牌与设备配对凭据——**重启或重新发版后无需重新授权或重新配对**，也不再依赖网页常亮或 15 秒快照。

## Mac 一键部署至现有服务器

```sh
bash experiments/navi-mcp/deploy-mac.sh
```

脚本优先从 1Password（`op://Agent-Secrets/P5 Phone - Navi MCP` 与 `op://Agent-Secrets/SSH - p5deploy`，通过 `~/.config/op/service_account_token` 免弹窗只读获取）拉取部署凭据，未配置 1Password 时自动回退到本机 `~/.config/p5-navi/keys.env` 与 `~/.ssh/id_ed25519_p5deploy`。服务器会在独立数据目录持久化 `navi.db`（权限 `0600`，与 `releases/release.*` 解耦），并在部署后自动校验 `/health`（确认 `sqlite` 已就绪）、OAuth 元数据与 `/mcp` 401 鉴权。

## 1. 在 ChatGPT 插件 / Dots 中配置

| 项目 | 设置 |
| --- | --- |
| MCP URL | `https://<你的域名>/mcp`（Streamable HTTP） |
| 认证 | OAuth，预注册客户端，`client_secret_post`，PKCE S256 |
| Client ID | `p5-navi` |
| Scope | `navi` |
| Resource | 与 MCP URL 完全一致 |
| 授权、令牌端点 | `/authorize` 和 `/token` |

在 ChatGPT 授权跳转页输入 `NAVI_OWNER_KEY` 即可完成绑定。

## 2. 在 iPhone 原生 App 中配对

打开 P5 Phone iOS App → **状态 → 右上角齿轮（设置） → 云同步 · MCP**：
1. 填写你的 HTTPS 服务器地址（如 `https://<你的域名>`）
2. 填入 `~/.config/p5-navi/keys.env` 中的 `NAVI_PHONE_KEY`
3. 点击 **配对并同步**

配对后设备 Bearer 令牌安全存入 iOS Keychain（永不暴露明文给网页）。此后每次启动、切回前台或在 App 内勾选任务时会自动双向同步：
- 双向同步每日任务、课程/目标进度、DDL 倒计时、五维与足迹、长期记忆、地点选项；
- 自动上传最近 7 天苹果日历（含已绑定的 Google 课表）与当前提醒事项镜像；
- 自动执行 ChatGPT Dots 下发的「创建/完成提醒事项」指令并写回系统提醒事项（iCloud）。

## 3. 网页端配对（可选）

打开 `https://<你的域名>/navi.html`，输入 `NAVI_PHONE_KEY` 即可通过同域 `HttpOnly` Cookie 与同一份 SQLite 数据库双向同步。
