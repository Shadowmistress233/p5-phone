# 架构评审与决策：T3 Code 作为 P5 Phone SNS 底座（克制版）

- **日期**：2026-12-20
- **状态**：待确认（已完成第一小步本地核验）
- **定位**：先把 SNS 做成一个**「不会主动提醒的 AI」**，复用已有 T3 Code 多厂商能力；等个人助理生态成熟后再接主动提醒/外部助理。

## 一、原始想法评审（去狂野化）

原始构想：**「在服务器上放一个 24×7 的 T3 Code，再接入 Mac 和台式机的 T3 Code，作为 P5 Phone SNS 底座。」**

### 保留的正确部分
1. **先砍掉主动提醒**：省去 APNs、Web Push、定时任务和后台唤醒，复杂度直降大半。
2. **复用 T3 Code 多厂商与跨机联动**：不用重写多模型登录、权限、工作流和子代理。

### 明确砍掉/暂缓的部分（防止过度设计）
1. **暂不在国外小 VPS 上再塞一套 T3 Server**：
   - 现有国外 VPS 已经稳跑 `p5-phone-mcp.service`（SQLite + 23 MCP 工具 + Caddy HTTPS），强行叠加 T3 Server 与多个 CLI 进程有 OOM 风险，还会额外增加无头 Linux 上多厂商 CLI 登录续签的运维负担。
   - **现状实测**：本机 Mac 已开启 `T3 Connect`（`t3 v0.1.17`），且已关联另一台主机 `momo`（状态 `reachable`、`full-access`）。在「不主动提醒」前提下，先复用 **Mac / `momo`** 即可，没必要为 24×7 空转再养一台重服务器。
2. **不走 Threebot 的私有 WebSocket RPC 路线**：
   - 调研实测已确认 Threebot 绑死 T3 内部 Effect RPC，T3 小版本升级（`v0.1.17`）就会导致部分接口失效或字段错位。
   - 只允许使用 T3 官方稳定入口：**`t3 thread` CLI（`list` / `start` / `send` / `show` / `configure`）** 或 **官方 MCP（`t3coderelay.com/mcp`）**。
3. **暂不做多角色聊天室（Rooms）与复杂记忆引擎**：
   - 数据真相继续唯一留在国外服务器 SQLite（23 个 MCP 工具）；SNS 只负责发消息、切单角色（绑定 Provider/模型）、收回复。

## 二、第一小步实测结果（已完成）

- 本机 CLI：`/Users/jiangyuelin/.local/bin/t3`（`v0.1.17`）
- 远程连接：`T3 Connect` 已开启，`t3 mcp url` 已返回可用 Relay MCP 地址（不入库）
- 已关联设备：`momo` 当前在线且可达（`reachable`, `full-access`）
- 接口契约烟雾测试：`t3 thread list --json` 正常返回合法 JSON 数组（1 个项目线程）
- 安全备注：本次校验国外 VPS 硬件规格时，本地 DNS 解析到代理 Fake-IP（`198.18.1.89`）触发 SSH `known_hosts` 指纹变化保护，已按规范中止连接未绕过，未修改任何服务器状态。

## 三、后续小步计划（每步都可独立验收）

1. **第二小步（最小对话桥接）**：在 `tools/navi-bridge/` 新增可选的 `t3` 后端模式，用 `t3 thread start/send/show` 把 P5 Phone 的 SNS 消息透传到指定 T3 项目线程（不碰 T3 内部 WS RPC）。
2. **第三小步（单角色 → 多角色卡）**：先配 1 张默认卡（双叶 / Navi），验证通过后再加第 2 张绑定不同 Provider/模型的角色卡。
3. **第四小步（按需再评估常驻主机）**：用 1~2 周确认真的有「关掉 Mac 和台式机时还必须在 SNS 聊天」的刚需，再单独评估是否给 T3 Server 上常驻主机或升级 VPS 规格。
