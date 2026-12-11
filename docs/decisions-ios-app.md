# 架构决策：P5 Phone iOS App（先 A 后 C 渐进演进）

- **日期**：2026-12-11
- **状态**：已确认
- **目标设备**：iPhone 17（个人自用，中国大陆校园环境）
- **签名策略**：免费 Apple ID（Personal Team，7 天续签；后续按需配 Xcode 局域网无线直装或 [SideStore](https://sidestore.io/) + 快捷指令自动续签）

## 最终选定方案

**先方案 A（极简原生 Swift 壳 + 现有零构建前端），在同一 Xcode 工程内向方案 C（纯 SwiftUI）平滑演进。**

### 为什么选这条路线
1. **100% 保留现有 P5 美术与零构建前端**：现有黑/白/红东京都市无框界面、P5 剪纸 HUD、全屏 SVG 地铁地图直接作为原生 App 的内嵌静态资源加载（单一事实来源，GitHub Pages 网页版也继续可用）。
2. **零第三方跨端依赖**：不引入 Capacitor / npm / CocoaPods 维护负担，全部基于 Apple 官方一方 SDK（`SwiftUI`、`WKWebView`、`EventKit`、`AppIntents`、`UIKit` Haptics）。
3. **原生底座与界面解耦，方便向方案 C 演进**：日历同步、快捷指令、震动反馈和状态镜像从第一天起就是纯 Swift 模块；未来添加桌面小组件（WidgetKit）、灵动岛（ActivityKit）或逐页替换成纯 SwiftUI 时，在同一个 Xcode 工程内直接增量迭代，零推倒重来。

## V1 原生联动范围（免费 Apple ID 100% 可用）
- **原生线性马达震动（Taptic Engine）**：切 Tab、点地图地标、勾任务、长期委托 `+1`/`−` 触发原生触觉反馈。
- **苹果日历联动（`EventKit`）**：直接读取 iPhone 系统日历（含已绑定的 Google 课表），自动按日期填充今日时段课程/日程；未授权或网页端运行自动回退到 `data/schedule.json`。
- **快捷指令 / 自动化（`AppIntents` + URL Scheme `p5phone://`）**：
  - 打开指定地图地点（如连上 Wi-Fi / 到达一食堂 / 麓山南路时自动触发打开该地点选项）
  - 快速向当前时段追加一条待办
  - 长期委托指定子项快速 `+1`（如记录 CS61C Lecture +1）
- **Swift 状态镜像**：前端状态变更时同步摘要至 `UserDefaults`，为后续 Phase C（SwiftUI 视图 / 小组件）做好底层数据准备。

## 暂缓项（Phase C / 视后续需求开启）
- **Apple Health（HealthKit）**：待购入 Apple Watch 或需要自动同步校园跑数据时接入。
- **桌面小组件 / 灵动岛（WidgetKit / ActivityKit）**：免费账号受限于 `App Groups` 共享容器权限，可先做只读日历/倒计时小组件，或待需要深度共享数据时再评估升级。
- **逐页替换成纯 SwiftUI**：在同一个 `ios/` Xcode 工程内按需替换。
