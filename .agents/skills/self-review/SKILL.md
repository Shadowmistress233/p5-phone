---
name: self-review
description: 交差或提 PR 前，派一个独立的只读子代理（全新上下文、无作者滤镜）按 AGENTS.md 与 DESIGN.md 对本次改动做严格自审，筛查出真问题再修复。适用于云端沙盒（Codex Cloud / Jules / Codespaces）或无多模型本机 CLI 时的自审闭环。
---

在提交 PR 或向用户交差之前，不要只凭自己的印象说「没问题」——开启一个**独立只读子代理**（全新上下文，不带作者的合理化滤镜）替你把关。

## 审查流程

1. **收集待审素材**：
   - 运行 `git status -s` 和 `git diff`（含已暂存与未暂存改动）；
   - 运行项目校验命令 `node scripts/verify-ci.mjs`（若环境有 Chromium，加 `--screenshots` 顺带生成手机端截图）。

2. **派发独立只读子代理**（如当前平台不支持子代理工具，则严格切换到独立审稿人角色逐项冷酷核查）：
   - 只允许它读取：`git diff`、`AGENTS.md`、`DESIGN.md`、`docs/ios-bridge-contract.md`（若改到桥接/原生层）以及校验输出/截图。
   - 严禁子代理修改任何文件，只输出**按严重度排序的问题清单**（`P0 阻断` / `P1 明显缺陷` / `P2 可选优化`），每条必须指向具体文件与原因。

3. **重点检查清单**：
   - **逻辑与契约**：JS 语法与 DOM ID 一致性、边界条件（空列表/超长标题/离线降级）、`sw.js` 缓存版本号是否随前端改动递增、是否破坏 `ios-bridge-contract.md`。
   - **P5 视觉与图形优先**：是否违反 `DESIGN.md`（一屏最多 1 块红色大形状、禁止给内容套框、苹方字体首位、无怪盗中二元素）或 `AGENTS.md`（`clip-path` 不用百分比、滑出面板禁 `loading="lazy"`、图形优先少写说明书文字）。
   - **隐私与安全**：绝对不允许提交明文 API Key、个人服务器 IP、Apple Team ID 或个人真实课表（私有课表应放 gitignored 的 `data/schedule.local.json`）。

4. **独立研判与闭环**：
   - 自己逐条核实子代理指出的问题（不盲从误报，也不放过真 bug）；
   - 修完所有 `P0` / `P1` 后重跑 `node scripts/verify-ci.mjs`，确认全部通过再提交 / 提 PR。
