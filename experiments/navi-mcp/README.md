# P5 Phone × MCP 单用户实验

参见 [VPS 部署与 ChatGPT 插件联调](REMOTE.md)。以下步骤仅用于本机测试。

在可信的单用户电脑上用 Node.js 24 启动。Web 主项目仍无需 npm。

```sh
cd experiments/navi-mcp
npm ci
export NAVI_MCP_TOKEN="$(openssl rand -hex 32)"
npm start
```

用同一台电脑的浏览器打开 `http://127.0.0.1:8787/navi.html`，同意共享后保持一个标签页在前台，切到 SNS。普通首页不启用同步。服务只提供公开课表和应用资源，浏览器里的行动来自这个端口独立的本地存储。

用支持 Streamable HTTP 的 MCP 客户端连接 `http://127.0.0.1:8787/mcp`。在客户端通过环境变量配置 Bearer 令牌，值为同一终端中的 `NAVI_MCP_TOKEN`，不要把它写入页面、仓库或提示词。实验仅使用 POST，无会话。可让客户端依次调用以下工具。

| 工具 | 参数示例 | 效果 |
| --- | --- | --- |
| get_today | `{}` | 返回北京时间日期、课程与行动摘要，15 秒无同步即失效 |
| send_navi_message | `{"message":"下午留了点空，继续 CS61C 吧。"}` | 在当前 SNS 对话显示带 MCP 来源的消息 |
| propose_action | `{"message":"先跑第一个测试，怎么样？","title":"完成 Cache 实验","slotId":"afternoon"}` | 显示可点的提案，当天点选才加入日程 |

时段为 morning、lunch、afternoon、evening。工具返回 queued 仅表示入队。前台页面约每 1.5 秒同步一次，最多暂存 20 条，重启服务会丢失未送达消息。已保存的消息留在浏览器中。SNS 回复仍走原有模型接口。

## 验证

`npm test` 通过官方 MCP 客户端和无头 Chromium 自动测试，默认使用 /usr/bin/chromium，可设置 CHROME_BIN。指定 NAVI_SCREENSHOT 为 PNG 输出路径可保存提案截图。测试自行启动临时端口，无需任何账号。

## 边界

仅适合本机、单标签页、单用户。浏览器同步端点依赖回环地址、Host、Origin 和自定义请求头，不防本机其他进程。不要将服务穿透或代理到公网。未接入官方个人 dot、原生 iOS 或后台推送。远程试用前需要确认 dot 支持自定义插件，并补齐 HTTPS、用户配对、授权与持久队列。

![MCP 消息与待确认行动](sns-example.png)
