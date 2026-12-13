import {
  isNativeIOS,
  requestAIConfig,
  saveNativeAIConfig,
  testNativeAIConnection,
  sendNativeAIChat,
  onNativeEvent
} from "./native-bridge.js";

const SNS_HISTORY_KEY = "p5-phone-sns-history-v1";
const WEB_AI_CONFIG_KEY = "p5-phone-ai-web-v1";

export const DEFAULT_PROVIDER_PRESETS = {
  openai: {
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini"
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
    return Array.isArray(parsed) ? parsed.slice(-30) : [];
  } catch {
    return [];
  }
}

export function saveSnsHistory(messages) {
  try {
    localStorage.setItem(SNS_HISTORY_KEY, JSON.stringify((messages || []).slice(-30)));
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
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === "\"") {
        inString = false;
      }
      continue;
    }
    if (ch === "\"") {
      inString = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return str.slice(start, i + 1);
    }
  }
  return null;
}

export function normalizeProposals(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (let i = 0; i < rawList.length && out.length < 4; i++) {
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
      reason: String(item.reason || "").trim(),
      accepted: Boolean(item.accepted)
    });
  }
  return out;
}

export function parseStructuredAssistantText(rawText) {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return { reply: "（模型返回为空）", proposals: [] };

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
    if (status === 401 || status === 403) return `API Key 无效或无权限 (${status})${suffix}`;
    if (status === 404) return `接口地址或模型名不存在 (404)${suffix}`;
    if (status === 429) return `请求触发限流或额度不足 (429)${suffix}`;
    if (status >= 500) return `中转站或上游服务异常 (${status})${suffix}`;
    return `请求失败 (HTTP ${status})${suffix}`;
  }
  if (err?.name === "AbortError") return "请求超时（45秒），请检查网络或中转站速度。";
  return "网页版请求被拦截或网络失败（浏览器可能存在 CORS 限制；装入 iPhone 原生 App 后无 CORS 限制）。";
}

async function callWebAI({ systemPrompt, messages, maxTokens }) {
  const cfg = loadWebRawConfig();
  if (!cfg.apiKey) {
    return { ok: false, error: "尚未配置 API Key，请先在右上角「接口」中填写。" };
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

export function buildStrategistSystemPrompt(snapshot) {
  const slotNames = (snapshot.remainingSlots || []).map((s) => `${s.id}(${s.label})`).join("、") || "evening(晚上)";
  const lines = [
    "你是 P5 Phone 里的「冷静军师」日程决策助手。",
    "定位与原则：",
    "1. 风格：冷静、干脆、高信息密度，按 UCB 效率直接给最优时间块分配。不卖萌、不说教、不打鸡血、不使用怪盗团中二词汇。",
    "2. 并存原则：学业（期末周/专业课/六级/CS61C）和娱乐休息（游戏、外出吃顿好的、放空）完全可以并存。先划出高收益的硬核时间块完成关键推进，再明确划出无负罪感的游戏/放松块，帮用户消除选择瘫痪。",
    "3. 严格依据下方实时上下文给建议，不要编造不存在的课程或地点。",
    "4. 必须严格输出一个合法的 JSON 对象（不要输出多余 Markdown 或解释），格式如下：",
    '{',
    '  "reply": "2~4句简明决策分析，直接给结论与排布逻辑（中文）",',
    '  "proposals": [',
    '    {',
    '      "id": "p1",',
    '      "type": "addSlotTask",',
    '      "slotId": "morning | lunch | afternoon | evening（优先选剩余时段）",',
    '      "title": "具体可执行的一步动作（16字以内）",',
    '      "locationId": "可选，从已解锁地点 id 中选",',
    '      "locationName": "可选，对应地点中文名",',
    '      "stat": "study | engineering | fitness | explore | life",',
    '      "points": 2,',
    '      "reason": "一句硬核理由（20字以内）"',
    '    }',
    '  ]',
    '}',
    "提案规则：每次给出 1~3 条高价值、互不冲突的具体提案供用户选择性接受；type 除 addSlotTask 外，也可用 openMap（填 locationId、locationName、title）或 openQuest（填 questId、title）。",
    "",
    "=== 当前实时状态（北京时间） ===",
    `日期时间：${snapshot.dateKey} ${snapshot.weekday} ${snapshot.timeHHMM}（当前时段：${snapshot.currentSlotLabel}；剩余可排时段：${slotNames}）`,
    `长沙天气：${snapshot.weatherLabel}${snapshot.weatherTemp !== null ? ` ${snapshot.weatherTemp}°C` : ""}${snapshot.rainBonus ? "（雨天红利 +1♪，适合室内核算推进）" : ""}`,
    `倒计时：${snapshot.countdownTitle}（${snapshot.countdownText}）`,
    "",
    "今日课程与已排任务：",
    snapshot.todaySlotsSummary || "暂无已排事项",
    "",
    "苹果提醒事项（含未排期收件箱）：",
    snapshot.remindersSummary || "未同步或为空",
    "",
    "进行中的长期委托：",
    snapshot.questsSummary || "暂无",
    "",
    "已解锁地图据点与用户自建选项：",
    snapshot.locationsSummary || "暂无",
    "",
    "五维近 14 天活跃与等级：",
    snapshot.statsSummary || "暂无"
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
      title: `${topQuest.title} ${nextSub ? `${nextSub.label} +1` : "推进 90 分钟"}`,
      locationId: "academic-ab",
      locationName: "教学区 A/B 座",
      stat: topQuest.stat || "engineering",
      points: 2,
      reason: snapshot.rainBonus ? "雨天红利 +1♪，先用 90 分钟吃下最高杠杆进度" : "精力高点先推主线，后续娱乐零负罪感",
      accepted: false
    });
  } else {
    proposals.push({
      id: `demo-1-${Date.now().toString(36)}`,
      type: "addSlotTask",
      slotId: primarySlot.id,
      title: "期末核心科目 60 分钟限时冲刺",
      locationId: "academic-ab",
      locationName: "教学区 A/B 座",
      stat: "study",
      points: 2,
      reason: "先锁定核心交付，切碎焦虑感",
      accepted: false
    });
  }

  proposals.push({
    id: `demo-2-${Date.now().toString(36)}`,
    type: "addSlotTask",
    slotId: laterSlot.id,
    title: wantsGame ? "固定 90 分钟安心开黑放松" : "回寝室开一局游戏 / 彻底放空",
    locationId: "dorm",
    locationName: "宿舍",
    stat: "life",
    points: 2,
    reason: "学完直接切休息块，避免边玩边内耗",
    accepted: false
  });

  if (topQuest) {
    proposals.push({
      id: `demo-3-${Date.now().toString(36)}`,
      type: "openQuest",
      questId: topQuest.id,
      title: `打开「${topQuest.title}」核对细分进度`,
      reason: `当前完成度 ${topQuest.pct}%，直接点进子项步进`,
      accepted: false
    });
  }

  const reply = `【离线演示模式】当前 ${snapshot.timeHHMM}（${snapshot.currentSlotLabel}），${snapshot.rainBonus ? "长沙有雨带 +1♪ 红利，" : ""}最优策略是把硬核推进和娱乐彻底切块：${primarySlot.label}先拿 1 个关键交付，${laterSlot.label}再无负担放松。点击下方任意提案即可直接排入今日；在右上角「接口」填入中转站或 Gemini Key 后即切换为真 AI 军师。`;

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
              resolve({ ok: false, error: payload?.error || "军师暂时无响应" });
              return;
            }
            resolve({
              ok: true,
              reply: String(payload.reply || "").trim() || "（模型返回为空）",
              proposals: normalizeProposals(payload.proposals)
            });
          });
          sendNativeAIChat({ requestId, systemPrompt, messages });
          setTimeout(() => {
            if (pendingChats.has(requestId)) {
              pendingChats.delete(requestId);
              resolve({ ok: false, error: "请求超时（45秒），请检查中转站或网络。" });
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
