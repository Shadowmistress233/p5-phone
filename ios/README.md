# P5 Phone iOS 快速开始

## 生成工程并安装

1. 安装支持 iPhone 17 的 Xcode 和 iOS 组件（使用 Xcode 26 或更新版本），再用 Homebrew 安装 XcodeGen（`brew install xcodegen`）。从仓库根目录生成并打开工程。

   ```sh
   cd ios
   xcodegen generate
   open P5Phone.xcodeproj
   ```

2. 在 Xcode 的 **Settings → Accounts** 登录 Apple 账户。打开 **P5Phone → Signing & Capabilities**，启用 **Automatically manage signing**，选择自己的 **Personal Team**。如果提示 Bundle Identifier 已被占用，在 `project.yml` 中换成自己的唯一标识并重新生成工程，再选一次 Team。
3. 用数据线连接并解锁 iPhone 17，按提示信任 Mac。在 **设置 → 隐私与安全性 → 开发者模式** 启用开发者模式，重启后确认。回到 Xcode，选择 iPhone 17 并按 **Run**。
4. 如果手机提示开发者不受信任，打开 **设置 → 通用 → VPN 与设备管理**，选择对应开发者并按屏幕提示建立信任。Personal Team 的描述文件有效期为七天，到期后在 Xcode 再运行一次即可。 [Apple 账户说明](https://developer.apple.com/help/account/basics/about-your-developer-account/) · [开发者模式](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)

构建阶段会把仓库根目录的网页运行文件复制到 App 内的 `WebApp/`。网页有更新时，重新 **Run** 即可同步资源。

## 快捷指令与 Wi-Fi 自动化

- 在「快捷指令」里搜索 **P5 Phone**，添加「打开地点选项」「添加今日待办」或「记录委托进度」。记录一次 CS61C Lecture 可填写委托 ID `cs61c`、子项 ID `lec`、增量 `1`。在 App 内首次开启日历同步时，允许完全访问日历。
- 要在连上校园 Wi-Fi 时打开地点或刷新今日，进入「快捷指令 → 自动化 → Wi-Fi」，选择网络和「立即运行」。添加「打开地点选项」并选择地点，或添加「打开 URL」动作，填入 `p5phone://today`。后者会回到今日，并在已授权时重新读取当天日程。 [Apple 的 Wi-Fi 自动化说明](https://support.apple.com/guide/shortcuts/setting-triggers-apde31e9638b/ios)
- 要通过 Wi-Fi 装新版本或续签，先在 Xcode 的 **Devices and Simulators** 中配对 iPhone。Mac 和 iPhone 在同一网络时，选择已配对的 iPhone 并按 **Run**，会重新打包网页并安装。 [Apple 的真机运行说明](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices)

## Dot 收件箱（实验分支）

1. 在原有签名、Bundle ID 和手机上用 Xcode 构建并覆盖安装，无需删除原 App。原生桥接代码在既有的 AppBridgeController.swift，Web 资源由原构建脚本复制。
2. 打开「状态 → 设置 → Dot 收件箱 → 配对手机」，在 iOS 安全输入框粘贴 Mac 上 ~/.config/p5-navi/keys.env 中的 NAVI_PHONE_KEY。配对替换网页版会话。使用网页版前请先在 App 断开连接。
3. 同步范围为今天的本地课表、地点、行动和完成状态。没有私人课表时是示例课表。iOS 系统日历和提醒事项不发给 Dot。
4. 让已授权的 Dot 发消息，在「SNS → Dot」查看。确认行动后在「今日」检查时段。普通 API 对话与 Dot 收件箱分开，手机只接收 Dot 消息。退出后可用普通消息验证下次打开补收。读取日程和发送行动提案需要 App 保持前台。
5. 断开连接会删除本机配对凭据。手机保留最近 100 条 Dot 消息，不纳入 JSON 备份。服务器保留尚未送达的消息（最多 20 条）。如需撤销插件授权，请在 ChatGPT 中断开插件。
