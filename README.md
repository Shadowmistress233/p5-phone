# P5 Phone

Persona 5 东京都市无框风格的个人日常终端（零打包纯静态 PWA + iOS 17 原生壳）。

- **在线预览（GitHub Pages）**：https://shadowmistress233.github.io/p5-phone/
- **视觉规范**：[DESIGN.md](./DESIGN.md)
- **协作规矩与避雷清单**：[AGENTS.md](./AGENTS.md)
- **更新日志**：[CHANGELOG.md](./CHANGELOG.md)

## 核心模块

- **今日（Today）**：P5 拼贴风日期/天气 HUD、可编辑多目标考试倒计时队列（支持一键 `CLEAR` 归档顺延）、4 时段实心图标进度轴、自定义时段行动与五维音符提升动效。
- **地图（Map）**：`1400×1880` 四向可拖动东京地铁风探索地图；内置 **68 张 8 大类红黑白木刻风透明插画贴纸**；支持 `+ 开图` 任意落点、0°/45°/90° 地铁支线延伸动画、更换图标与二段确认删除。
- **SNS（Navi）**：P5 原生社交气泡对话流、多份自定义 API 接口与在线模型探测、多对话线程管理、滑动窗口上下文保护、安全 Markdown 渲染、一键「阶段复盘」迷你雷达图形卡。
- **状态与设置（Status / SYSTEM）**：近 14 天五维雷达图、实心图标十格斜切进度条、支持细分进度条与迷你环图的长期委托、木刻视觉锚点三级 `SYSTEM` 设置菜单。
- **iOS 17 原生壳（`ios/`）**：WKWebView + Bridge V4，支持 Keychain 独立安全存储 API Key、系统日历/提醒事项双向同步与定时时段通知。

## 本地运行与验收

本项目前端**零构建依赖**，任意静态文件服务即可启动：

```bash
python3 -m http.server 8080
# 浏览器打开 http://127.0.0.1:8080/
```

运行自动化验收（JS 语法、JSON、68 张贴纸完整性、DOM ID 校验、隐私红线 + 可选无头 Chrome 402×874 截图）：

```bash
node scripts/verify-ci.mjs
# 附带手机截图验收（需要本机已装 Chrome/Chromium）
node scripts/verify-ci.mjs --screenshots ci-screenshots
```

### 自定义私有课表（不会提交到 Git）

默认读取公开示例 [data/schedule.json](./data/schedule.json)。如需使用自己的课表，复制一份为 `data/schedule.local.json`（已在 `.gitignore` 中忽略），应用与 Xcode 构建都会优先加载它。

## iOS 真机运行（macOS + Xcode 15+）

```bash
cd ios
xcodegen generate --spec project.yml
open P5Phone.xcodeproj
```

在 Xcode 的 `Signing & Capabilities` 选择你的 Apple ID（Personal Team）并修改 Bundle Identifier，连接 iPhone 按 `⌘R` 即可安装。构建脚本 [ios/scripts/sync-web.sh](./ios/scripts/sync-web.sh) 会自动将全部 Web 与插画资源打包进 App。
