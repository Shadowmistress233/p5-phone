# 架构决策：P5 Phone × Navi MCP 持久化与三端同步（方案 A）

- **日期**：2026-12-19
- **状态**：已确认
- **目标用户**：单人自用（中国大陆校园环境，iPhone 17 原生壳 + Web + ChatGPT Dots）

## 最终选定方案

**方案 A：在现有 Node.js 24 服务器上使用本机 SQLite 单文件数据库（`node:sqlite` WAL 模式），作为 ChatGPT Dots（MCP）、iOS 原生壳与网页版的统一状态中心。**

### 为什么选这条路线
1. **零新增服务器与零月费**：直接复用已跑通 HTTPS 与 `systemd` 自动发布的 Node.js 24 服务器，单人数据量仅数百 KB，本机 SQLite 延迟最低、零额外进程维护成本。
2. **根治旧原型三大痛点**：
   - 不再依赖网页常亮与 15 秒内存快照，ChatGPT Dots 随时可读可写；
   - OAuth 令牌与手机配对会话落盘保存，服务重启或代码发版后无需重新授权配对；
   - 数据库文件存放于发版目录外的独立数据路径，升级代码不影响个人数据。
3. **写操作直接生效，贴合 Dots 语音/对话操控习惯**：
   - 日程任务增改勾选、课程与目标进度推进、DDL/考试倒计时（Palaces）增改攻克、长期记忆维护、地图地点选项添加均直接落库生效；
   - 仅删除类高风险操作在工具描述中要求模型先与用户口头确认；
   - 保留 `send_navi_message` 可选向 P5 Phone SNS 推送消息。

## 三端数据流与苹果生态打通

1. **P5 Phone 核心状态（双向同步）**：
   - 同步对象：`days`（每日时段任务）、`quests`（在学课程与个人目标）、`palaces`（DDL 倒计时）、`stats` & `logs`（五维成长与足迹）、`locations` & `locationActivities`、`naviMemories`（长期记忆），以及私有周课表模板 `scheduleTemplate`（仅存私有服务器 SQLite，绝不进公开 Git 仓库）。
   - 鉴权方式：Web 端继续使用同域 `HttpOnly` Cookie（`__Host-navi`）；iOS 原生壳通过 `/api/pair` 换取长期设备 Bearer Token 并存入 iOS Keychain，走原生 `URLSession`（零 CORS）调用 `/api/sync`。
   - 首次连接保护：当服务端尚未初始化数据（`version = 0`）时，以已配对手机的现有本地数据作为初始基线；离线双端并发修改时按实体 ID 合并，避免覆盖丢失。
2. **苹果日历（含已绑定的 Google 课表）**：
   - iOS 原生壳在同步时自动附带今日起连续 7 天的 `EventKit` 日历事件，存入 SQLite `calendar_days` 表，供 Dots 通过 `get_schedule` / `get_navi_context` 准确读取真实课表与空档。
3. **苹果提醒事项（EventKit）**：
   - 读：iOS 原生壳同步时镜像当前未完成与今日已完成的提醒事项至 SQLite `reminders_cache` 表，Dots 随时调用 `list_reminders` 读取。
   - 写：Dots 调用 `create_reminder` / `complete_reminder` 写入 `reminder_commands` 队列并即时更新缓存视图；iPhone 启动或切回前台同步时自动调用 `RemindersService` 写入系统提醒事项并同步至 iCloud，再回传执行结果与最新列表。
