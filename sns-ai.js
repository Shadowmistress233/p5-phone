import {
  isNativeIOS,
  requestAIConfig,
  saveNativeAIConfig,
  testNativeAIConnection,
  sendNativeAIChat,
  onNativeEvent
} from "./native-bridge.js";

const SNS_HISTORY_KEY = "p5-phone-sns-history-v2";
const WEB_AI_CONFIG_KEY = "p5-phone-ai-web-v1";

export const MODEL_QUICK_PRESETS = {
  openai: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"],
  gemini: ["gemini-2.5-flash", "gemini-2.5-pro"]
};

export const DEFAULT_PROVIDER_PRESETS = {
  openai: {
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "claude-sonnet-5-5"
  },
  gemini: {
    provider: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-2.5-flash"
  }
};

const VALID_SLOTS = new Set(["morning", "lunch", "afternoon", "evening"]);
const VALID_STATS = new Set(["study", "engineering", "fitness", "explore", "life"]);

export function loadSnsHistory() {
  try {
    const raw = localStorage.getItem(SNS_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(-36) : [];
  } catch {
    return [];
  }
}

export function saveSnsHistory(messages) {
  try {
    localStorage.setItem(SNS_HISTORY_KEY, JSON.stringify((messages || []).slice(-36)));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearSnsHistory() {
  try {
    localStorage.removeItem(SNS_HISTORY_KEY);
  } catch {
    // Ignore
  }
}

function maskKey(key) {
  const clean = String(key || "").trim();
  if (!clean) return "";
  if (clean.length >= 6) return `••••${clean.slice(-4)}`;
  return "••••";
}

function loadWebRawConfig() {
  try {
    const raw = localStorage.getItem(WEB_AI_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_PROVIDER_PRESETS.openai, apiKey: "" };
    const parsed = JSON.parse(raw);
    const provider = parsed?.provider === "gemini" ? "gemini" : "openai";
    const preset = DEFAULT_PROVIDER_PRESETS[provider];
    return {
      provider,
      baseUrl: String(parsed?.baseUrl || preset.baseUrl).trim(),
      model: String(parsed?.model || preset.model).trim(),
      apiKey: String(parsed?.apiKey || "").trim()
    };
  } catch {
    return { ...DEFAULT_PROVIDER_PRESETS.openai, apiKey: "" };
  }
}

export function getWebPublicConfig() {
  const cfg = loadWebRawConfig();
  return {
    provider: cfg.provider,
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    hasApiKey: Boolean(cfg.apiKey),
    apiKeyMasked: maskKey(cfg.apiKey)
  };
}

export function saveWebConfig(input) {
  const prev = loadWebRawConfig();
  const provider = input?.provider === "gemini" ? "gemini" : "openai";
  const preset = DEFAULT_PROVIDER_PRESETS[provider];
  const baseUrl = String(input?.baseUrl ?? "").trim() || preset.baseUrl;
  const model = String(input?.model ?? "").trim() || preset.model;

  if (baseUrl && !/^https?:\/\//i.test(baseUrl)) {
    return { ok: false, config: getWebPublicConfig(), error: "接口地址必须以 https:// 或 http:// 开头" };
  }

  let apiKey = prev.apiKey;
  if (input?.clearApiKey) {
    apiKey = "";
  } else if (typeof input?.apiKey === "string" && input.apiKey.trim()) {
    apiKey = input.apiKey.trim();
  }

  const next = { provider, baseUrl, model, apiKey };
  localStorage.setItem(WEB_AI_CONFIG_KEY, JSON.stringify(next));
  return { ok: true, config: getWebPublicConfig() };
}

function normalizeOpenAIUrl(baseUrl) {
  const clean = String(baseUrl || DEFAULT_PROVIDER_PRESETS.openai.baseUrl).trim().replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(clean)) return clean;
  if (/\/v1(?:beta\/openai)?$/i.test(clean)) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

function normalizeGeminiUrl(baseUrl, model) {
  const clean = String(baseUrl || DEFAULT_PROVIDER_PRESETS.gemini.baseUrl).trim().replace(/\/+$/, "");
  if (/:generateContent$/i.test(clean)) return clean;
  const safeModel = encodeURIComponent(String(model || DEFAULT_PROVIDER_PRESETS.gemini.model).trim());
  return `${clean}/models/${safeModel}:generateContent`;
}

function extractBalancedJson(text) {
  const str = String(text || "");
  const start = str.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < str.length; i++) {
    const ch = str[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === "\"") inString = false;
      continue;
    }
    if (ch === "\"") inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return str.slice(start, i + 1);
    }
  }
  return null;
}

export function normalizeProposals(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (let i = 0; i < rawList.length && out.length < 3; i++) {
    const item = rawList[i];
    if (!item || typeof item !== "object") continue;
    const type = ["addSlotTask", "openMap", "openQuest"].includes(item.type) ? item.type : "addSlotTask";
    const title = String(item.title || item.label || "").trim();
    if (!title) continue;

    const slotId = VALID_SLOTS.has(item.slotId) ? item.slotId : "afternoon";
    const stat = VALID_STATS.has(item.stat) ? item.stat : "";
    const points = stat ? Math.max(1, Math.min(3, Number(item.points) || 2)) : 0;

    out.push({
      id: String(item.id || `p-${Date.now().toString(36)}-${i}`),
      type,
      title,
      slotId: type === "addSlotTask" ? slotId : "",
      locationId: String(item.locationId || "").trim(),
      locationName: String(item.locationName || "").trim(),
      stat,
      points,
      questId: String(item.questId || "").trim(),
      accepted: Boolean(item.accepted)
    });
  }
  return out;
}

export function parseStructuredAssistantText(rawText) {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return { reply: "刚刚信号断了一下，再发一次？", proposals: [] };

  const candidates = [trimmed];
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) candidates.push(fenceMatch[1].trim());
  const balanced = extractBalancedJson(trimmed);
  if (balanced) candidates.push(balanced);

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand);
      if (parsed && typeof parsed === "object" && typeof parsed.reply === "string" && parsed.reply.trim()) {
        return {
          reply: parsed.reply.trim(),
          proposals: normalizeProposals(parsed.proposals)
        };
      }
    } catch {
      // Try next candidate
    }
  }

  return { reply: trimmed, proposals: [] };
}

function friendlyWebFetchError(err, status, bodyText) {
  if (status) {
    let msg = "";
    try {
      const parsed = JSON.parse(bodyText || "{}");
      msg = parsed?.error?.message || parsed?.message || "";
    } catch {
      msg = "";
    }
    const suffix = msg ? `：${String(msg).slice(0, 90)}` : "";
    if (status === 401 || status === 403) return `Key 无效或无权限 (${status})${suffix}`;
    if (status === 404) return `地址或模型不存在 (404)${suffix}`;
    if (status === 429) return `触发限流或额度不足 (429)${suffix}`;
    if (status >= 500) return `上游服务异常 (${status})${suffix}`;
    return `请求失败 (${status})${suffix}`;
  }
  if (err?.name === "AbortError") return "请求超时，稍后再试。";
  return "网页端可能被浏览器 CORS 拦截；装到 iPhone 原生 App 里可直接连通。";
}

async function callWebAI({ systemPrompt, messages, maxTokens }) {
  const cfg = loadWebRawConfig();
  if (!cfg.apiKey) {
    return { ok: false, error: "还没填 Key，点右上角 Navi 填一下。" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  const startedAt = performance.now();

  try {
    if (cfg.provider === "gemini") {
      const url = normalizeGeminiUrl(cfg.baseUrl, cfg.model);
      const body = {
        contents: messages.map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: String(m.content || "") }]
        })),
        generationConfig: {
          temperature: 0.4,
          ...(maxTokens ? { maxOutputTokens: maxTokens } : { responseMimeType: "application/json" })
        }
      };
      if (systemPrompt) {
        body.systemInstruction = { parts: [{ text: systemPrompt }] };
      }

      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": cfg.apiKey
        },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      const text = await res.text();
      if (!res.ok) return { ok: false, error: friendlyWebFetchError(null, res.status, text) };
      const json = JSON.parse(text);
      const parts = json?.candidates?.[0]?.content?.parts || [];
      const rawReply = parts.map((p) => p?.text || "").join("").trim();
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - startedAt),
        model: cfg.model,
        rawReply
      };
    }

    const url = normalizeOpenAIUrl(cfg.baseUrl);
    const apiMessages = [];
    if (systemPrompt) apiMessages.push({ role: "system", content: systemPrompt });
    for (const m of messages) {
      apiMessages.push({
        role: m.role === "assistant" ? "assistant" : "user",
        content: String(m.content || "")
      });
    }
    const body = {
      model: cfg.model,
      messages: apiMessages,
      temperature: 0.4,
      ...(maxTokens ? { max_tokens: maxTokens } : {})
    };

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, error: friendlyWebFetchError(null, res.status, text) };
    const json = JSON.parse(text);
    const content = json?.choices?.[0]?.message?.content;
    const rawReply = Array.isArray(content)
      ? content.map((part) => (typeof part === "string" ? part : part?.text || "")).join("").trim()
      : String(content || "").trim();

    return {
      ok: true,
      latencyMs: Math.round(performance.now() - startedAt),
      model: json?.model || cfg.model,
      rawReply
    };
  } catch (err) {
    return { ok: false, error: friendlyWebFetchError(err) };
  } finally {
    clearTimeout(timer);
  }
}

export function buildNaviSystemPrompt(snapshot) {
  const slotNames = (snapshot.remainingSlots || []).map((s) => `${s.id}(${s.label})`).join("、") || "evening(晚上)";
  const lines = [
    "你是手机聊天里的「Navi」，用户在日常和学习上的冷静搭子。",
    "说话方式（极其重要）：",
    "1. 像真人在手机发短信一样说话：简短、自然、干脆、冷静有逻辑，直接给最优时间块结论。",
    "2. 禁止长篇大论！每次回复最多 1~2 句短话，可用单个换行符拆成 2 条短气泡，每句控制在 28 字以内。不要列表、不要说教、不要卖萌、不要怪盗中二词、不要提「系统/接口/红利/模式」。",
    "3. 学习（期末/专业课/CS61C）和打游戏、外出吃饭完全可以并存：先划出一块硬核学习拿交付，再给一块安心放松时间，帮对方消除纠结。",
    "4. 严格输出单个合法 JSON（不要 Markdown 代码块）：",
    '{',
    '  "reply": "1~2句自然短回复（可用\\n拆成两条短消息）",',
    '  "proposals": [',
    '    {',
    '      "id": "p1",',
    '      "type": "addSlotTask",',
    '      "slotId": "morning | lunch | afternoon | evening",',
    '      "title": "极简动作名（12字以内）",',
    '      "locationId": "可选，已解锁地点 id",',
    '      "locationName": "可选，地点名",',
    '      "stat": "study | engineering | fitness | explore | life",',
    '      "points": 2',
    '    }',
    '  ]',
    '}',
    "提案最多给 3 条最关键的；也可使用 openMap（locationId/locationName/title）或 openQuest（questId/title）。纯闲聊时 proposals 可为空数组 []。",
    "",
    "=== 此刻真实状态（北京时间） ===",
    `时间：${snapshot.dateKey} ${snapshot.weekday} ${snapshot.timeHHMM}（当前：${snapshot.currentSlotLabel}；剩余可排：${slotNames}）`,
    `长沙天气：${snapshot.weatherLabel}${snapshot.weatherTemp !== null ? ` ${snapshot.weatherTemp}°C` : ""}`,
    `今日课表与安排：\n${snapshot.todaySlotsSummary || "暂无"}`,
    `苹果提醒事项：\n${snapshot.remindersSummary || "无"}`,
    `进行中委托：\n${snapshot.questsSummary || "无"}`,
    `已解锁地点与选项：\n${snapshot.locationsSummary || "无"}`,
    `近14天五维：${snapshot.statsSummary || "无"}`
  ];
  return lines.join("\n");
}

export function buildLocalDemoResponse(userText, snapshot) {
  const remaining = snapshot.remainingSlots || [];
  const primarySlot = remaining[0] || { id: "evening", label: "晚上" };
  const laterSlot = remaining[1] || remaining[0] || { id: "evening", label: "晚上" };
  const topQuest = snapshot.activeQuests?.[0];
  const wantsGame = /游戏|玩|放松|打|摸鱼|吃/.test(userText || "");

  const proposals = [];
  if (topQuest) {
    const nextSub = (topQuest.subtasks || []).find((s) => (s.current || 0) < (s.target || 1)) || topQuest.subtasks?.[0];
    proposals.push({
      id: `demo-1-${Date.now().toString(36)}`,
      type: "addSlotTask",
      slotId: primarySlot.id,
      title: `${topQuest.title} ${nextSub ? nextSub.label : "推进一节"}`,
      locationId: "academic-ab",
      locationName: "教学区 A/B 座",
      stat: topQuest.stat || "engineering",
      points: 2,
      accepted: false
    });
  } else {
    proposals.push({
      id: `demo-1-${Date.now().toString(36)}`,
      type: "addSlotTask",
      slotId: primarySlot.id,
      title: "专业课 60 分钟限时推进",
      locationId: "academic-ab",
      locationName: "教学区 A/B 座",
      stat: "study",
      points: 2,
      accepted: false
    });
  }

  proposals.push({
    id: `demo-2-${Date.now().toString(36)}`,
    type: "addSlotTask",
    slotId: laterSlot.id,
    title: wantsGame ? "开黑 90 分钟" : "回寝室打两把放松",
    locationId: "dorm",
    locationName: "宿舍",
    stat: "life",
    points: 2,
    accepted: false
  });

  const rainLine = snapshot.rainBonus ? "外面在下雨，正好先在室内啃一块硬任务。" : `${primarySlot.label}头脑清醒，先把主线推掉一块。`;
  const reply = `${rainLine}\n${laterSlot.label}留出来放心玩，下面点哪个我直接帮你排进去。`;

  return { reply, proposals };
}

export function createAIClient({ onConfigUpdate }) {
  const pendingTests = new Map();
  const pendingChats = new Map();
  let saveResolvers = [];

  if (isNativeIOS()) {
    onNativeEvent("aiConfig", (payload) => {
      if (payload && typeof onConfigUpdate === "function") {
        onConfigUpdate({
          provider: payload.provider === "gemini" ? "gemini" : "openai",
          baseUrl: String(payload.baseUrl || ""),
          model: String(payload.model || ""),
          hasApiKey: Boolean(payload.hasApiKey),
          apiKeyMasked: String(payload.apiKeyMasked || "")
        });
      }
    });

    onNativeEvent("aiConfigSaved", (payload) => {
      if (payload?.config && typeof onConfigUpdate === "function") {
        onConfigUpdate(payload.config);
      }
      const resolvers = saveResolvers;
      saveResolvers = [];
      for (const resolve of resolvers) resolve(payload || { ok: false, error: "保存失败" });
    });

    onNativeEvent("aiTestResult", (payload) => {
      const reqId = payload?.requestId;
      const resolve = reqId ? pendingTests.get(reqId) : null;
      if (resolve) {
        pendingTests.delete(reqId);
        resolve(payload);
      }
    });

    onNativeEvent("aiChatResult", (payload) => {
      const reqId = payload?.requestId;
      const resolve = reqId ? pendingChats.get(reqId) : null;
      if (resolve) {
        pendingChats.delete(reqId);
        resolve(payload);
      }
    });
  }

  return {
    initConfig() {
      if (isNativeIOS()) {
        requestAIConfig();
      } else if (typeof onConfigUpdate === "function") {
        onConfigUpdate(getWebPublicConfig());
      }
    },

    saveConfig(configInput) {
      if (isNativeIOS()) {
        return new Promise((resolve) => {
          saveResolvers.push(resolve);
          saveNativeAIConfig(configInput);
          setTimeout(() => {
            const idx = saveResolvers.indexOf(resolve);
            if (idx !== -1) {
              saveResolvers.splice(idx, 1);
              resolve({ ok: false, error: "原生配置保存超时" });
            }
          }, 5000);
        });
      }
      const result = saveWebConfig(configInput);
      if (result.config && typeof onConfigUpdate === "function") {
        onConfigUpdate(result.config);
      }
      return Promise.resolve(result);
    },

    async testConnection() {
      const requestId = `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      if (isNativeIOS()) {
        return new Promise((resolve) => {
          pendingTests.set(requestId, resolve);
          testNativeAIConnection(requestId);
          setTimeout(() => {
            if (pendingTests.has(requestId)) {
              pendingTests.delete(requestId);
              resolve({ ok: false, error: "测试连接超时（45秒）" });
            }
          }, 47000);
        });
      }
      const res = await callWebAI({
        systemPrompt: "Reply with OK only.",
        messages: [{ role: "user", content: "OK?" }],
        maxTokens: 10
      });
      if (!res.ok) return { requestId, ok: false, error: res.error };
      return { requestId, ok: true, latencyMs: res.latencyMs, model: res.model };
    },

    async chat({ systemPrompt, messages }) {
      const requestId = `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      if (isNativeIOS()) {
        return new Promise((resolve) => {
          pendingChats.set(requestId, (payload) => {
            if (!payload?.ok) {
              resolve({ ok: false, error: payload?.error || "Navi 暂时没回信" });
              return;
            }
            resolve({
              ok: true,
              reply: String(payload.reply || "").trim() || "刚刚信号断了一下，再发一次？",
              proposals: normalizeProposals(payload.proposals)
            });
          });
          sendNativeAIChat({ requestId, systemPrompt, messages });
          setTimeout(() => {
            if (pendingChats.has(requestId)) {
              pendingChats.delete(requestId);
              resolve({ ok: false, error: "请求超时，稍后再试。" });
            }
          }, 48000);
        });
      }

      const res = await callWebAI({ systemPrompt, messages });
      if (!res.ok) return { ok: false, error: res.error };
      const parsed = parseStructuredAssistantText(res.rawReply);
      return { ok: true, reply: parsed.reply, proposals: parsed.proposals };
    }
  };
}
