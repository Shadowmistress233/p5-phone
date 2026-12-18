# P5 Navi Local Bridge (`agy` + `codex`)

零外部依赖的本机私有流式网关，把你本机已登录的 **`agy` CLI**（Gemini 4 Neon / Carbon / Hydrogen / Claude）和 **`codex` CLI**（GPT）桥接为标准 OpenAI 兼容 SSE 接口，供 P5 Phone 的「Navi 接口」直接切换使用。

## 启动

```bash
node tools/navi-bridge/server.mjs
```

首次启动会自动生成个人私有令牌并写入 `~/.config/p5-navi-bridge/token`（权限 `0600`，不进仓库）。

## 在 P5 Phone 中填入

打开 **状态 → 设置 → Navi 接口 → `+ 新增`**：
- **接口类型**：OpenAI 兼容
- **接口地址**：`http://<你的 Mac 局域网 IP>:8790/v1`（本机浏览器可填 `http://127.0.0.1:8790/v1`）
- **API 密钥**：填入 `~/.config/p5-navi-bridge/token` 中的令牌
- 点击 **拉取模型列表**，即可在 `agy/*` 与 `codex/*` 之间自由切换（例如 `agy/gemini-4-hydrogen-medium`、`agy/gemini-4-neon-high`、`codex/gpt-6.2-sol`）。

> 仅限个人私有单设备使用；如需出门 5G 远程连接，请配合 Tailscale 或自有 HTTPS 反代使用，勿将裸 HTTP 端口直接暴露到公网。
