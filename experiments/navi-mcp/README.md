# P5 Phone × Navi MCP（SQLite 持久化 + 三端双向同步）

参见 [VPS 部署与 ChatGPT Dots 联调](REMOTE.md)。本服务使用 Node.js 24 内置 `node:sqlite`（WAL 模式），将 P5 Phone 状态、私有周课表、苹果日历（含 Google 课表）、苹果提醒事项镜像、OAuth 令牌与手机配对凭据统一落盘。

## 本机启动与测试

```sh
cd experiments/navi-mcp
npm ci
export NAVI_MCP_TOKEN="$(openssl rand -hex 32)"
npm start
```

验证测试：

```sh
cd experiments/navi-mcp
npm test
```

## 已包装的 MCP 工具（ChatGPT Dots 可直接读写）

- **全局与日程只读**：`get_navi_context`、`get_today`、`get_schedule`（支持 1~14 天，优先展示 iPhone 同步的苹果/Google 日历事件，无日历时回退周课表）
- **每日时段任务（直接生效）**：`add_slot_task`、`complete_slot_task`（自动结算五维 XP 与足迹）、`update_slot_task`
- **课程与个人目标（直接生效）**：`list_quests`、`step_quest_subtask`（自动结算五维 XP 与足迹）、`add_quest_subtask`、`upsert_quest`、`delete_quest`
- **DDL / 考试倒计时 Palaces（直接生效）**：`list_palaces`、`upsert_palace`、`clear_palace`
- **五维复盘、长期记忆与地图**：`get_stats_and_logs`、`manage_memory`、`list_locations`、`add_location_activity`
- **苹果提醒事项（EventKit 双向桥接）**：`list_reminders`、`create_reminder`、`complete_reminder`（指令落库，iPhone 打开或切回前台时自动写入系统提醒事项并同步 iCloud）
- **SNS 消息（可选）**：`send_navi_message`、`propose_action`
