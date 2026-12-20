# 远程实验与 ChatGPT 插件联调

仅供个人在独立 HTTPS 子域名测试。每个实例支持一个手机会话和一个预注册的 ChatGPT OAuth 客户端。安装插件后仍需验证个人 dot 的可用工具列表。当前只能向 P5 Phone 网页投递。原生壳、APNs、SNS 反向唤醒和跨设备历史同步未接入。

## VPS

1. 准备独立子域名、有效 TLS 证书、系统级 Node.js 24 和可用的本机端口 8787。保留原有站点，选择独立目录部署此分支。示例 systemd 单元假定代码位于 /opt/p5-phone，安装前检查路径和服务名没有冲突。
2. 在 experiments/navi-mcp 执行 `npm ci --omit=dev`。只反代 Node 服务，不要用仓库目录作为网站根目录。
3. 将以下变量置于仅 root 可读的 /etc/p5-navi.env（0600）。为后三个变量分别运行一次 `openssl rand -hex 32`，用密码管理器保存。密钥只在对应页面输入，勿放入聊天、URL、Git 或访问日志。远程模式不设置 NAVI_MCP_TOKEN。

| 变量 | 值 |
| --- | --- |
| NAVI_ORIGIN | 站点源，如 `https://navi.example.org`，末尾无斜杠 |
| NAVI_CALLBACK | ChatGPT 管理页显示的完整 HTTPS 回调地址，逐字匹配 |
| NAVI_OWNER_KEY | 在自有域名的授权页面确认 ChatGPT 访问 |
| NAVI_PHONE_KEY | 在自有域名的 /navi.html 配对手机 |
| NAVI_CLIENT_SECRET | 仅在插件配置的 OAuth 客户端密钥栏填写 |

4. 安装同目录的 p5-navi.service 到 /etc/systemd/system，执行 `systemctl daemon-reload` 和 `systemctl enable --now p5-navi`。队列位于 /var/lib/p5-navi/queue.json，明文存储未收取消息，限制文件和备份访问。单进程运行。
5. 在独立 TLS 虚拟主机转发整个域名，包括 /.well-known 路径。拒绝外部访问 8787。关闭敏感路径的请求日志，限制配对和授权入口的请求频率。Nginx 的 location 示例：

```nginx
location / {
    access_log off;
    client_max_body_size 128k;
    proxy_pass http://127.0.0.1:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For "";
    proxy_set_header Forwarded "";
    proxy_buffering off;
}
```

Caddy 独立站点可使用 `reverse_proxy 127.0.0.1:8787`，在代理块内设置 `header_up -X-Forwarded-For`。校验配置后再重载现有代理。HTTP 必须重定向到 HTTPS。

## 插件设置


按 [OpenAI 认证说明](https://developers.openai.com/plugins/build/auth) 使用预注册客户端。若界面只支持动态注册或不允许添加自建服务，先停止联调，保留认证。

| 项目 | 设置 |
| --- | --- |
| MCP URL | 站点源 + /mcp，Streamable HTTP |
| 认证 | OAuth，预注册客户端，client_secret_post，PKCE S256 |
| Client ID | p5-navi |
| Scope | navi |
| Resource | 与 MCP URL 完全一致 |
| 授权、令牌端点 | /authorize 和 /token |

先检查 /.well-known/oauth-protected-resource/mcp 与 /.well-known/oauth-authorization-server 的 JSON，未授权 POST /mcp 应返回 401。授权时确认浏览器域名。打开 /navi.html 配对并允许共享，保持单个前台标签页。在 dot 中检查工具是否可见，先发送一条无敏感数据的测试消息，再调用 get_today 和 propose_action。确认页面点击前没有写入，点击后今日可见。

手机会话最长一天，重新配对会替换旧会话。访问令牌有效一小时，刷新令牌每次轮换，有效期 30 天。重启服务会撤销所有会话和令牌，须重新配对授权。日程快照只驻留内存，15 秒后不可查询。纯文本可离线排队，提案需新鲜日程，队列上限 20 条。停用时停止服务并移除该站点代理，另行处理持久队列。

[ChatGPT 插件页](https://chatgpt.com/plugins) 若有 **+ → Add custom MCP server**，可填写上述参数，再选 **Create as a plugin**。plugin 目录提供便携清单模板，使用前在副本中将 mcp.json 的 navi.example.org 换成实际域名。此模板供私有联调，认证参数在连接界面填写，不用于公开上架。不要在清单里填写任何密钥。创建连接后还需验证个人 dot 是否能看见该插件。

## 已预置 p5-phone-mcp 的 Mac 部署

若目标已有专用部署账号及从 /opt/p5-phone-mcp 执行 npm start 的 p5-phone-mcp.service，使用本节替代上方的通用 systemd 模板。先确认 Mac 已验证 SSH 主机指纹，备份好 ~/.config/p5-navi/keys.env（首次运行会生成）。从本分支干净检出执行：

```sh
bash experiments/navi-mcp/deploy-mac.sh
```

脚本使用当前提交和本机已有的专用 SSH 密钥，仅传送运行资源及实验目录，生成独立版本并切换 current。默认使用 ChatGPT 稳定回调地址，如果管理页面提供了连接专属地址，通过 NAVI_CALLBACK 指定。服务重启会要求重新配对。不要将 keys.env 上传到 Git 或粘贴到聊天。服务器各版本目录中的 .env 亦须保密。
