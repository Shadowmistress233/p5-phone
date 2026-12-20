# 架构决策记录：SNS 通讯录（多项目 T3 好友）与角色头像库

- **日期**：2026-12-21
- **状态**：已确认并进入实现
- **来源**：`$grill` 三轮追问（强度：深挖）

## 一、已拍板结论（结论 + 理由）

1. **首版仅管本机 Mac（Q1 = A）**
   - **结论**：首版只接入本机 Mac 上的 T3 Code 项目与线程；数据结构预留 `environmentId` 字段（当前固定 `"local"`），UI 仅展示当前主机名。
   - **理由**：`t3 v0.1.17` 官方本地 CLI 无 `--environment` 参数，且跨机主机 `momo` 当前离线；先跑通稳定本地闭环，后续按需升级跨机调度层。

2. **左侧抽屉双 Tab「消息 / 通讯录」（Q2 = A）**
   - **结论**：SNS 左侧抽屉顶部切换「消息 / 通讯录」。内置置顶好友「双叶」（`futaba`，绑定 `~/p5-navi-workspace`，不可删除），独占记忆本、阶段复盘、`p5-navi` 查库与 `<proposals>`/`<memory>` 卡片；新增好友各自绑定一个 T3 项目目录与独立模型。
   - **理由**：贴合微信/社交软件心智，彻底隔离「个人生活学习」与「代码项目开发」，避免人设和记忆互串。

3. **轻量自然语言派活，不做重型 IDE 控件（Q3 = A）**
   - **结论**：把 SNS 做成「P5 皮肤版轻量 T3 对话客户端」，通过自然语言与项目自带 `AGENTS.md` / Skills 协作，不加彩色 Diff / PR / 审批流。
   - **理由**：满足手机随手派活与改代码需求，同时保持界面轻盈克制。

4. **T3 真实线程作为真源（Q4 = A）**
   - **结论**：通过官方 `t3 thread list --project <path> --json` 与 `t3 thread show --messages N --json` 拉取并展示真实线程，Mac T3 Desktop 与手机无缝续聊；断网时回退本地缓存。
   - **理由**：避免手机与电脑各自维护孤立线程列表；全走官方 CLI，绝不碰私有 WebSocket RPC。

5. **白名单目录浏览器 + 手输兜底（Q5 = A）**
   - **结论**：`navi-bridge` 提供受白名单限制的目录浏览与新建目录接口（默认仅限 `~/workspace` 与 `~`，校验 `realpath` 防 `..` 逃逸，过滤隐藏目录与 `node_modules`）；选定后自动调 `t3 project add <path>`（已注册则复用）。
   - **理由**：`t3 v0.1.17` 无 `project list` 且手机不能弹 Finder，白名单浏览兼顾顺手与安全。

6. **先搭底座与清晰可用 UI，大改 UI 留待下一步（Q7 = A）**
   - **结论**：本步聚焦数据模型、桥接接口与模块化的最小可用界面，保持黑红白 P5 语言简洁克制，不提前精雕视觉细节。
   - **理由**：解耦功能底座与全局视觉重构，避免写两遍废代码。

7. **16 张统一斜切相框 P5 头像库入仓库（Q6 + Q8 = B）**
   - **结论**：头像放在 `assets/avatars/*.png` + `data/avatars-catalog.json`（含双叶、用户提供的 6 张彩底角色贴纸透明抠图，以及从总览图底部「チャット用キャラアイコン」提取并套用同款斜切彩底框补齐的 9 位常驻角色）。
   - **理由**：按用户选择直接随仓库同步与构建，公开仓库与本机打包保持一致。

8. **通讯录持久化在 Mac 本机（Q9）**
   - **结论**：通讯录真源存在 `~/.config/p5-navi-bridge/contacts.json`（权限 `0600`），手机端通过桥接读写并缓存至 `localStorage`。
   - **理由**：重装 iPhone App 不丢好友配置，Mac 网页与 iPhone 共享同一份通讯录。

## 二、核心数据模型

```json
{
  "id": "futaba | ct-...",
  "name": "双叶",
  "subtitle": "生活与学习",
  "avatar": "futaba",
  "environmentId": "local",
  "projectPath": "/Users/.../p5-navi-workspace",
  "model": "t3/default",
  "builtIn": true,
  "isNavi": true
}
```

## 三、安全边界与明确不做

- **安全边界**：所有 `/v1/t3/*` 接口均需 Bearer 鉴权（`timingSafeEqual`）；目录浏览与项目绑定强制校验 `T3_BROWSE_ROOTS` `realpath` 白名单；线程读取与发送强制校验归属对应联系人的 `projectPath`（越界返回 `403`）；iOS 原生代理复用 Keychain 令牌与 `RedirectGuard`，不向网页暴露明文密钥。
- **暂不做**：跨机 `momo` 执行、Diff/PR/终端面板、群聊 Rooms、全局视觉大改。
