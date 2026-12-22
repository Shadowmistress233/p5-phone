# P5 Phone — AGENTS.md（项目导航与踩坑避雷清单）

> 每次改动 `p5-phone/` 前先读本文件与 [DESIGN.md](./DESIGN.md)。本文件只留硬规矩与真实踩过的坑，保持精简。

## 产品定位与协作铁律（硬规矩）

1. **核心价值聚焦「现实生活可视化」**：本 App 核心是 **「今日（日程节奏）+ 地图（选点与行动）+ 状态（五维与目标成长）」**；**SNS 聊天降级为可开关的实验室功能**，AI 深度对话与复盘交由外部成熟客户端（如 T3 Code / Muse）通过 MCP / CLI 读写本 App 私有数据，不与成熟 AI 客户端硬拼聊天壳。
2. **需求动手前先做“业界方案 + 难点评估”**：接到新需求后，先向用户说明目前业界成熟的做法与参考范式、以及该需求在本项目（静态 Web + WKWebView + 单人维护）中难以实现或不划算硬造轮子的地方，双方对齐后再动手。
3. **改前端先出效果图 + 必须经 Claude 审美复审**：凡涉及前端 UI/交互改动，**禁止直接改仓库代码**；必须先出可视化方案图（`html_preview` → `html_render`），并**强制派只读 `claude-sonnet-5-5`（medium）审核效果图一轮**、收敛问题后再给用户确认，用户拍板后才动代码。

## 关键入口与构建命令

- **Web 前端（纯静态 ES Module，零打包）**：`index.html`、`styles.css`、`app.js`、`map-svg.js`、`sns-ai.js`、`native-bridge.js`、`sw.js`、`data/*.json`、`assets/landmarks/*.png`（68 张木刻贴纸）。
- **iOS 17 原生壳**：`ios/project.yml`、`ios/P5Phone/`、`ios/scripts/sync-web.sh`（每次构建自动同步全部 Web、`data/`、`assets/` 至 `P5Phone.app/WebApp/`）。
- **模拟器构建校验**：
  ```bash
  DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer xcodebuild \
    -project ios/P5Phone.xcodeproj -scheme P5Phone -configuration Debug \
    -sdk iphonesimulator CODE_SIGNING_ALLOWED=NO -derivedDataPath /tmp/p5phone-dd build
  ```
- **模型分工与审查机制**：
  - **本机 Mac 环境**：前端/规划用 `agy`；重逻辑/Swift 用 `codex (gpt-6.2-sol)`；P5 插画用 `codex` 内置 `image_gen`；UI 审美把关用只读 `claude-sonnet-5-5-medium`。
  - **云端沙盒环境（Codex Cloud / Jules / Codespaces）**：无本机多模型 CLI 与 Xcode，请**先运行 `node scripts/verify-ci.mjs`**，再按 `.agents/skills/self-review/SKILL.md` **开启一个独立只读子代理**（全新上下文、无作者滤镜）对照 `AGENTS.md` 与 `DESIGN.md` 做自审，修完所有 P0/P1 再提 PR；跳过 `xcodebuild` 真机构建步骤。
- **内置仓库级 Skills（`.agents/skills/`）**：`self-review`（独立子代理自审）、`de-slop`（去 AI 味）、`prove-it`（证据验收）、`grill`（追问澄清）、`tidy`（清理瘦身）、`architect`（技术选型）。
- **私有课表保护**：公开仓库的 `data/schedule.json` 仅为示例；个人真实课表放在 gitignored 的 `data/schedule.local.json`，切勿提交真实课表、服务器 IP 或 API Key。

## 踩坑与避雷清单（绝不再犯）

1. **图形优先，克制纯文字**：用户是图形爱好者。能用实心图标、图形进度条、斜切几何锚点、插画贴纸表达的状态和引导，就不要写一整句说明书式提示文字。
2. **苹方字体优先**：`--font-sans` 永远把 `"PingFang SC", -apple-system` 放最前，不要让 Google `Noto Sans SC` 抢占正文；SNS 气泡正文用 `500` 字重、加粗 `700`，不要全段 `700` 加粗或给加粗加红下划线。
3. **插画绝不手搓 SVG**：地点贴纸、App 图标一律用 `codex` 内置 `image_gen`（GPT Image 2.6）按 `#0B0B0F / #FFFFFF / #E60012` 三色纯白底 `3×3` 精灵图批量生成再透明抠图，绝不手写廉价几何剪影。
4. **底部面板 `clip-path` 禁止用百分比**：`polygon(0 10%, ...)` 在面板长高时会斜切掉左上角标题；必须写固定像素（如 `polygon(0 18px, 100% 0, 100% 100%, 0 100%)`）并给足 `padding-top`。
5. **隐藏滑出面板里禁止 `loading="lazy"`**：放在 `translateY(105%)` 视口外的贴纸/图片加 `loading="lazy"` 会在首次展开时全空白；直接 `decoding="async"`。
6. **地图画布与 iOS 触摸手势**：世界画布必须远大于手机视口（当前 `1400×1880`），且展开底部面板时动态增加 `bottomInset` 放宽拖动下限；`setPointerCapture` 只能在拖动超过 `7px` 阈值后再调用，避免吞掉 iOS WKWebView 的点击事件。
7. **SNS 输入、渲染与 Toast 避让**：输入框必须用自动增高的 `<textarea>` 而非单行 `<input>`；Markdown 列表/标题保持在单个气泡内不拆碎；Toast 在 SNS 页与地图页需避开底部发送栏和底部面板按钮。
8. **禁止堆砌与硬编码**：低频系统配置统一收进 `SYSTEM` 三级菜单（状态页右上角齿轮进入），不在「今日」底部堆状态条；AI 接口支持多份配置与在线拉取 `/models`，不硬编码模型列表。
9. **Xcode 签名与凭据红线**：`ios/P5Phone.xcodeproj` 已 gitignore；若重跑 `xcodegen generate`，必须先静默提取并回写本地 `DEVELOPMENT_TEAM` 与 `PRODUCT_BUNDLE_IDENTIFIER`；严禁在代码、日志或回复中打印明文 API Key 或 Team ID。
10. **视觉实测与小步发版**：前端视觉改动必须用无头 Chrome `402×874 @2x` 截图并 `read_file` 肉眼验收（等待 DOM 渲染就绪再操作）；按小步 Conventional Commits 提交，每次发版同步更新 `CHANGELOG.md`、`ios/project.yml` 版本号、`sw.js` 缓存名并打语义化 Git Tag。
