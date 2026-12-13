import {
  isNativeIOS,
  requestAIConfig,
  saveNativeAIConfig,
  selectNativeAIProfile,
  deleteNativeAIProfile,
  fetchNativeAIModels,
  testNativeAIConnection,
  sendNativeAIChat,
  onNativeEvent
} from "./native-bridge.js";

const SNS_THREADS_KEY = "p5-phone-sns-threads-v1";
const LEGACY_SNS_HISTORY_KEY = "p5-phone-sns-history-v2";
const WEB_AI_PROFILES_KEY = "p5-phone-ai-profiles-web-v2";
const LEGACY_WEB_AI_CONFIG_KEY = "p5-phone-ai-web-v1";

export const MAX_CONTEXT_MESSAGES = 30;
export const MAX_CONTEXT_CHARS = 24000;
const MAX_THREADS = 16;
const MAX_MESSAGES_PER_THREAD = 100;

export const DEFAULT_PROVIDER_URLS = {
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta"
};

const VALID_SLOTS = new Set(["morning", "lunch", "afternoon", "evening"]);
const VALID_STATS = new Set(["study", "engineering", "fitness", "explore", "life"]);

/* ==========================================================================
   CONVERSATION THREADS & SLIDING-WINDOW CONTEXT GUARD
   ========================================================================== */
export function createEmptyThread(dateKey = "") {
  return {
    id: `th-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    title: "新对话",
    dateKey: dateKey || "",
    updatedAt: Date.now(),
    messages: []
  };
}

export function deriveThreadTitle(messages) {
  const firstUser = (messages || []).find((m) => m.role === "user" && String(m.content || "").trim());
  if (!firstUser) return "新对话";
  const clean = String(firstUser.content).replace(/\s+/g, " ").trim();
  return clean.length > 16 ? `${clean.slice(0, 16)}…` : clean;
}

export function loadSnsThreads(todayDateKey = "") {
  try {
    const raw = localStorage.getItem(SNS_THREADS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.threads) && parsed.threads.length > 0) {
        const activeId = parsed.threads.some((t) => t.id === parsed.activeThreadId)
          ? parsed.activeThreadId
          : parsed.threads[0].id;
        return { activeThreadId: activeId, threads: parsed.threads.slice(0, MAX_THREADS) };
      }
    }
    // Migrate legacy single thread if present
    const legacyRaw = localStorage.getItem(LEGACY_SNS_HISTORY_KEY);
    if (legacyRaw) {
      const legacyMsgs = JSON.parse(legacyRaw);
      if (Array.isArray(legacyMsgs) && legacyMsgs.length > 0) {
        const migrated = {
          id: "th-migrated",
          title: deriveThreadTitle(legacyMsgs),
          dateKey: todayDateKey || "",
          updatedAt: Date.now(),
          messages: legacyMsgs.slice(-MAX_MESSAGES_PER_THREAD)
        };
        const store = { activeThreadId: migrated.id, threads: [migrated] };
        saveSnsThreads(store);
        return store;
      }
    }
  } catch {
    // Fallback below
  }
  const initial = createEmptyThread(todayDateKey);
  return { activeThreadId: initial.id, threads: [initial] };
}

export function saveSnsThreads(store) {
  try {
    const trimmed = {
      activeThreadId: store.activeThreadId,
      threads: (store.threads || []).slice(0, MAX_THREADS).map((t) => ({
        ...t,
        messages: (t.messages || []).slice(-MAX_MESSAGES_PER_THREAD)
      }))
    };
    localStorage.setItem(SNS_THREADS_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

export function buildBoundedContextMessages(messages) {
  const valid = (messages || []).filter((m) => !m.isError && (m.role === "user" || m.role === "assistant"));
  const selected = [];
  let charCount = 0;

  for (let i = valid.length - 1; i >= 0 && selected.length < MAX_CONTEXT_MESSAGES; i--) {
    const content = String(valid[i].content || "").trim();
    if (!content) continue;
    if (selected.length > 0 && charCount + content.length > MAX_CONTEXT_CHARS) break;
    selected.unshift({ role: valid[i].role, content });
    charCount += content.length;
  }

  return {
    messages: selected,
    totalValid: valid.length,
    sentCount: selected.length,
    charCount,
    truncated: valid.length > selected.length
  };
}

/* ==========================================================================
   MULTI-PROFILE STORAGE (WEB FALLBACK) & URL NORMALIZATION
   ========================================================================== */
function maskKey(key) {
  const clean = String(key || "").trim();
  if (!clean) return "";
  if (clean.length >= 6) return `••••${clean.slice(-4)}`;
  return "••••";
}

function inferProfileName(baseUrl, provider, fallbackIndex = 1) {
  try {
    if (baseUrl) {
      const u = new URL(baseUrl);
      if (u.hostname) return u.hostname.replace(/^www\./i, "");
    }
  } catch {
    // Ignore invalid URL
  }
  return provider === "gemini" ? "Gemini" : `接口 ${fallbackIndex}`;
}

function createDefaultWebStore() {
  return {
    activeProfileId: "default",
    profiles: [
      {
        id: "default",
        name: "默认接口",
        provider: "openai",
        baseUrl: "",
        model: "",
        cachedModels: [],
        apiKey: ""
      }
    ]
  };
}

function loadWebRawStore() {
  try {
    const raw = localStorage.getItem(WEB_AI_PROFILES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
        const activeId = parsed.profiles.some((p) => p.id === parsed.activeProfileId)
          ? parsed.activeProfileId
          : parsed.profiles[0].id;
        return {
          activeProfileId: activeId,
          profiles: parsed.profiles.map((p, idx) => ({
            id: String(p.id || `p-${idx}`),
            name: String(p.name || inferProfileName(p.baseUrl, p.provider, idx + 1)),
            provider: p.provider === "gemini" ? "gemini" : "openai",
            baseUrl: String(p.baseUrl || "").trim(),
            model: String(p.model || "").trim(),
            cachedModels: Array.isArray(p.cachedModels) ? p.cachedModels.map(String).filter(Boolean) : [],
            apiKey: String(p.apiKey || "").trim()
          }))
        };
      }
    }

    // Migrate legacy v1 web config
    const legacy = localStorage.getItem(LEGACY_WEB_AI_CONFIG_KEY);
    if (legacy) {
      const p = JSON.parse(legacy);
      const provider = p?.provider === "gemini" ? "gemini" : "openai";
      const baseUrl = String(p?.baseUrl || "").trim();
      const migrated = {
        activeProfileId: "default",
        profiles: [
          {
            id: "default",
            name: inferProfileName(baseUrl, provider, 1),
            provider,
            baseUrl,
            model: String(p?.model || "").trim(),
            cachedModels: [],
            apiKey: String(p?.apiKey || "").trim()
          }
        ]
      };
      localStorage.setItem(WEB_AI_PROFILES_KEY, JSON.stringify(migrated));
      return migrated;
    }
  } catch {
    // Fallback below
  }
  return createDefaultWebStore();
}

function toPublicStore(rawStore) {
  return {
    activeProfileId: rawStore.activeProfileId,
    profiles: rawStore.profiles.map((p) => ({
      id: p.id,
      name: p.name,
      provider: p.provider,
      baseUrl: p.baseUrl,
      model: p.model,
      cachedModels: Array.isArray(p.cachedModels) ? p.cachedModels : [],
      hasApiKey: Boolean(p.apiKey),
      apiKeyMasked: maskKey(p.apiKey)
    }))
  };
}

function saveWebRawStore(store) {
  localStorage.setItem(WEB_AI_PROFILES_KEY, JSON.stringify(store));
}

function saveWebProfile(input) {
  const store = loadWebRawStore();
  const provider = input?.provider === "gemini" ? "gemini" : "openai";
  const rawUrl = String(input?.baseUrl ?? "").trim();
  const baseUrl = rawUrl || DEFAULT_PROVIDER_URLS[provider];

  if (!/^https?:\/\//i.test(baseUrl)) {
    return { ok: false, ...toPublicStore(store), error: "地址须以 https:// 或 http:// 开头" };
  }

  const incomingId = String(input?.id || "").trim();
  const existingIdx = incomingId ? store.profiles.findIndex((p) => p.id === incomingId) : -1;
  const prev = existingIdx >= 0 ? store.profiles[existingIdx] : null;

  const id = prev ? prev.id : (incomingId || `pf-${Date.now().toString(36)}`);
  const name = String(input?.name ?? "").trim() || inferProfileName(baseUrl, provider, store.profiles.length + 1);
  const model = String(input?.model ?? (prev?.model || "")).trim();
  const cachedModels = Array.isArray(input?.cachedModels)
    ? [...new Set(input.cachedModels.map((m) => String(m).trim()).filter(Boolean))].slice(0, 300)
    : (prev?.cachedModels || []);

  let apiKey = prev?.apiKey || "";
  if (input?.clearApiKey) {
    apiKey = "";
  } else if (typeof input?.apiKey === "string" && input.apiKey.trim()) {
    apiKey = input.apiKey.trim();
  }

  const nextProfile = { id, name, provider, baseUrl, model, cachedModels, apiKey };
  if (existingIdx >= 0) {
    store.profiles[existingIdx] = nextProfile;
  } else {
    store.profiles.push(nextProfile);
  }
  if (input?.activate !== false) {
    store.activeProfileId = id;
  }
  saveWebRawStore(store);
  return { ok: true, savedId: id, ...toPublicStore(store) };
}

function selectWebProfile(id) {
  const store = loadWebRawStore();
  if (store.profiles.some((p) => p.id === id)) {
    store.activeProfileId = id;
    saveWebRawStore(store);
  }
  return toPublicStore(store);
}

function deleteWebProfile(id) {
  const store = loadWebRawStore();
  store.profiles = store.profiles.filter((p) => p.id !== id);
  if (store.profiles.length === 0) {
    const fresh = createDefaultWebStore();
    saveWebRawStore(fresh);
    return { ok: true, ...toPublicStore(fresh) };
  }
  if (!store.profiles.some((p) => p.id === store.activeProfileId)) {
    store.activeProfileId = store.profiles[0].id;
  }
  saveWebRawStore(store);
  return { ok: true, ...toPublicStore(store) };
}

function normalizeOpenAIChatUrl(baseUrl) {
  const clean = String(baseUrl || DEFAULT_PROVIDER_URLS.openai).trim().replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(clean)) return clean;
  if (/\/v1(?:beta\/openai)?$/i.test(clean)) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

function normalizeOpenAIModelsUrl(baseUrl) {
  const clean = String(baseUrl || DEFAULT_PROVIDER_URLS.openai).trim().replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(clean)) return clean.replace(/\/chat\/completions$/i, "/models");
  if (/\/models$/i.test(clean)) return clean;
  if (/\/v1(?:beta\/openai)?$/i.test(clean)) return `${clean}/models`;
  return `${clean}/v1/models`;
}

function normalizeGeminiChatUrl(baseUrl, model) {
  const clean = String(baseUrl || DEFAULT_PROVIDER_URLS.gemini).trim().replace(/\/+$/, "");
  if (/:generateContent$/i.test(clean)) return clean;
  const safeModel = encodeURIComponent(String(model || "").trim());
  return `${clean}/models/${safeModel}:generateContent`;
}

function normalizeGeminiModelsUrl(baseUrl) {
  const clean = String(baseUrl || DEFAULT_PROVIDER_URLS.gemini).trim().replace(/\/+$/, "");
  if (/\/models$/i.test(clean)) return clean;
  const stripped = clean.replace(/\/models\/[^/]+(?::generateContent)?$/i, "");
  return `${stripped}/models`;
}

/* ==========================================================================
   RESPONSE PARSING & WEB FETCH
   ========================================================================== */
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

function getWebProfileById(store, profileId) {
  const id = profileId || store.activeProfileId;
  return store.profiles.find((p) => p.id === id) || store.profiles[0];
}

async function fetchWebModels(profileId) {
  const store = loadWebRawStore();
  const cfg = getWebProfileById(store, profileId);
  if (!cfg?.apiKey) {
    return { ok: false, profileId: cfg?.id || "", models: [], error: "请先填写并保存 API Key。" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    let models = [];
    if (cfg.provider === "gemini") {
      const url = normalizeGeminiModelsUrl(cfg.baseUrl);
      const res = await fetch(url, {
        method: "GET",
        headers: { "x-goog-api-key": cfg.apiKey },
        signal: controller.signal
      });
      const text = await res.text();
      if (!res.ok) return { ok: false, profileId: cfg.id, models: [], error: friendlyWebFetchError(null, res.status, text) };
      const json = JSON.parse(text);
      const raw = Array.isArray(json?.models) ? json.models : [];
      models = raw
        .filter((m) => !Array.isArray(m?.supportedGenerationMethods) || m.supportedGenerationMethods.includes("generateContent"))
        .map((m) => String(m?.name || "").replace(/^models\//, "").trim())
        .filter(Boolean);
    } else {
      const url = normalizeOpenAIModelsUrl(cfg.baseUrl);
      const res = await fetch(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${cfg.apiKey}` },
        signal: controller.signal
      });
      const text = await res.text();
      if (!res.ok) return { ok: false, profileId: cfg.id, models: [], error: friendlyWebFetchError(null, res.status, text) };
      const json = JSON.parse(text);
      const raw = Array.isArray(json?.data) ? json.data : [];
      models = raw.map((m) => String(m?.id || "").trim()).filter(Boolean);
    }

    models = [...new Set(models)].sort((a, b) => a.localeCompare(b));
    cfg.cachedModels = models.slice(0, 300);
    if (!cfg.model && models.length > 0) {
      cfg.model = models[0];
    }
    saveWebRawStore(store);
    return { ok: true, profileId: cfg.id, models, store: toPublicStore(store) };
  } catch (err) {
    return { ok: false, profileId: cfg.id, models: [], error: friendlyWebFetchError(err) };
  } finally {
    clearTimeout(timer);
  }
}

async function callWebAI({ profileId, systemPrompt, messages, maxTokens }) {
  const store = loadWebRawStore();
  const cfg = getWebProfileById(store, profileId);
  if (!cfg?.apiKey) {
    return { ok: false, error: "还没填 Key，点右上角 Navi 填一下。" };
  }
  if (!cfg.model) {
    return { ok: false, error: "还没选模型，点右上角 Navi 先点「检测模型」。" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  const startedAt = performance.now();

  try {
    if (cfg.provider === "gemini") {
      const url = normalizeGeminiChatUrl(cfg.baseUrl, cfg.model);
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

    const url = normalizeOpenAIChatUrl(cfg.baseUrl);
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
    "1. 像真人在手机发消息一样自然、干脆、冷静有条理，直接给最优时间块结论。",
    "2. 默认简明精炼（2~4 句内讲清楚）；只有需要拆解多步安排时才用简洁 Markdown（如 **加粗** 和 `- ` 列表），不要说教、不要卖萌、不要怪盗中二词、不要提「系统/接口/红利/模式」。",
    "3. 学习（期末/专业课/CS61C）和打游戏、外出吃饭完全可以并存：先划出一块硬核学习拿交付，再给一块安心放松时间，帮对方消除纠结。",
    "4. 严格输出单个合法 JSON（不要 Markdown 代码块包裹整个 JSON）：",
    '{',
    '  "reply": "自然连贯的回复（支持简洁 Markdown 加粗和短列表，不必强行拆碎）",',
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

function normalizeStorePayload(payload) {
  if (!payload || !Array.isArray(payload.profiles)) return null;
  const profiles = payload.profiles.map((p, idx) => ({
    id: String(p.id || `pf-${idx}`),
    name: String(p.name || `接口 ${idx + 1}`),
    provider: p.provider === "gemini" ? "gemini" : "openai",
    baseUrl: String(p.baseUrl || ""),
    model: String(p.model || ""),
    cachedModels: Array.isArray(p.cachedModels) ? p.cachedModels.map(String).filter(Boolean) : [],
    hasApiKey: Boolean(p.hasApiKey),
    apiKeyMasked: String(p.apiKeyMasked || "")
  }));
  if (profiles.length === 0) return null;
  const activeProfileId = profiles.some((p) => p.id === payload.activeProfileId)
    ? payload.activeProfileId
    : profiles[0].id;
  return { activeProfileId, profiles };
}

export function createAIClient({ onStoreUpdate }) {
  const pendingModels = new Map();
  const pendingTests = new Map();
  const pendingChats = new Map();
  let saveResolvers = [];

  if (isNativeIOS()) {
    onNativeEvent("aiConfig", (payload) => {
      const normalized = normalizeStorePayload(payload);
      if (normalized && typeof onStoreUpdate === "function") onStoreUpdate(normalized);
    });

    onNativeEvent("aiConfigSaved", (payload) => {
      const normalized = normalizeStorePayload(payload);
      if (normalized && typeof onStoreUpdate === "function") onStoreUpdate(normalized);
      const resolvers = saveResolvers;
      saveResolvers = [];
      for (const resolve of resolvers) resolve(payload || { ok: false, error: "保存失败" });
    });

    onNativeEvent("aiModelsResult", (payload) => {
      const reqId = payload?.requestId;
      const resolve = reqId ? pendingModels.get(reqId) : null;
      if (resolve) {
        pendingModels.delete(reqId);
        resolve(payload);
      }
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
      } else if (typeof onStoreUpdate === "function") {
        onStoreUpdate(toPublicStore(loadWebRawStore()));
      }
    },

    saveProfile(configInput) {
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
      const res = saveWebProfile(configInput);
      const normalized = normalizeStorePayload(res);
      if (normalized && typeof onStoreUpdate === "function") onStoreUpdate(normalized);
      return Promise.resolve(res);
    },

    selectProfile(id) {
      if (isNativeIOS()) {
        selectNativeAIProfile(id);
        return;
      }
      const updated = selectWebProfile(id);
      if (typeof onStoreUpdate === "function") onStoreUpdate(updated);
    },

    deleteProfile(id) {
      if (isNativeIOS()) {
        return new Promise((resolve) => {
          saveResolvers.push(resolve);
          deleteNativeAIProfile(id);
          setTimeout(() => {
            const idx = saveResolvers.indexOf(resolve);
            if (idx !== -1) {
              saveResolvers.splice(idx, 1);
              resolve({ ok: false, error: "删除超时" });
            }
          }, 5000);
        });
      }
      const res = deleteWebProfile(id);
      const normalized = normalizeStorePayload(res);
      if (normalized && typeof onStoreUpdate === "function") onStoreUpdate(normalized);
      return Promise.resolve(res);
    },

    async fetchModels(profileId) {
      const requestId = `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      if (isNativeIOS()) {
        return new Promise((resolve) => {
          pendingModels.set(requestId, resolve);
          fetchNativeAIModels(requestId, profileId);
          setTimeout(() => {
            if (pendingModels.has(requestId)) {
              pendingModels.delete(requestId);
              resolve({ requestId, ok: false, models: [], error: "拉取模型超时（30秒）" });
            }
          }, 32000);
        });
      }
      const res = await fetchWebModels(profileId);
      if (res.store && typeof onStoreUpdate === "function") onStoreUpdate(res.store);
      return { requestId, ok: res.ok, profileId: res.profileId, models: res.models || [], error: res.error };
    },

    async testConnection(profileId) {
      const requestId = `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      if (isNativeIOS()) {
        return new Promise((resolve) => {
          pendingTests.set(requestId, resolve);
          testNativeAIConnection(requestId, profileId);
          setTimeout(() => {
            if (pendingTests.has(requestId)) {
              pendingTests.delete(requestId);
              resolve({ ok: false, error: "测试连接超时（45秒）" });
            }
          }, 47000);
        });
      }
      const res = await callWebAI({
        profileId,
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
