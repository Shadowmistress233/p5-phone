import {
  isNativeIOS,
  requestAIConfig,
  saveNativeAIConfig,
  selectNativeAIProfile,
  deleteNativeAIProfile,
  fetchNativeAIModels,
  testNativeAIConnection,
  sendNativeAIChat,
  sendNativeAIChatStream,
  cancelNativeAIChat,
  sendNativeBridgeRequest,
  onNativeEvent
} from "./native-bridge.js";

const SNS_THREADS_KEY = "p5-phone-sns-threads-v1";
const LEGACY_SNS_HISTORY_KEY = "p5-phone-sns-history-v2";
const WEB_AI_PROFILES_KEY = "p5-phone-ai-profiles-web-v2";
const LEGACY_WEB_AI_CONFIG_KEY = "p5-phone-ai-web-v1";

export const MAX_CONTEXT_MESSAGES = 30;
export const MAX_CONTEXT_CHARS = 24000;
export const MAX_NAVI_MEMORIES = 30;
const MAX_THREADS = 24;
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
          id: `th-migrated-${Date.now().toString(36)}`,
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
  for (let i = 0; i < rawList.length && out.length < 4; i++) {
    const item = rawList[i];
    if (!item || typeof item !== "object") continue;
    const allowed = ["addSlotTask", "addQuestSubtask", "openMap", "openQuest"];
    const type = allowed.includes(item.type) ? item.type : "addSlotTask";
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
      target: type === "addQuestSubtask" ? Math.max(1, Math.round(Number(item.target) || 1)) : 0,
      unit: type === "addQuestSubtask" ? String(item.unit || "项").trim().slice(0, 4) : "",
      accepted: Boolean(item.accepted)
    });
  }
  return out;
}

export function deriveThreadDigest(thread) {
  const valid = (thread?.messages || []).filter((m) => !m.isError && String(m.content || "").trim());
  if (valid.length === 0) return "";
  const firstUser = valid.find((m) => m.role === "user");
  const lastAssistant = [...valid].reverse().find((m) => m.role === "assistant");
  const uText = String(firstUser?.content || thread?.title || "").replace(/\s+/g, " ").trim().slice(0, 36);
  const aText = String(lastAssistant?.content || "").replace(/[#*`>\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 56);
  const datePart = thread?.dateKey ? `[${thread.dateKey}] ` : "";
  if (uText && aText) return `${datePart}问：${uText} -> 结论：${aText}`;
  return `${datePart}${uText || aText}`;
}

export function stripHiddenTagsForStream(rawText) {
  let out = String(rawText || "");
  // Remove complete <proposals>...</proposals> and <memory>...</memory> blocks
  out = out.replace(/<proposals>[\s\S]*?<\/proposals>/gi, "");
  out = out.replace(/<memory>[\s\S]*?<\/memory>/gi, "");
  // Hide any incomplete trailing <proposals... or <memory... tag while streaming
  out = out.replace(/<(?:proposals|memory)(?:\b[\s\S]*)?$/i, "");
  // Also hide a tiny partial prefix like "<pro" or "<mem" at the very end of the stream
  out = out.replace(/<(?:p(?:r(?:o(?:p(?:o(?:s(?:a(?:l(?:s)?)?)?)?)?)?)?)?|m(?:e(?:m(?:o(?:r(?:y)?)?)?)?)?)$/i, "");
  return out.trimEnd();
}

function normalizeMemoryOps(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (const item of rawList.slice(0, 5)) {
    if (!item || typeof item !== "object") continue;
    const op = ["add", "update", "remove"].includes(item.op) ? item.op : "add";
    const id = String(item.id || "").trim();
    const text = String(item.text || "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (op === "remove" && !id && !text) continue;
    if (op !== "remove" && !text) continue;
    out.push({ op, id, text });
  }
  return out;
}

export function applyMemoryOps(existingMemories, ops, todayKey = "") {
  const list = Array.isArray(existingMemories) ? existingMemories.map((m) => ({ ...m })) : [];
  const applied = [];

  for (const opItem of ops || []) {
    if (opItem.op === "remove") {
      const idx = list.findIndex((m) => (opItem.id && m.id === opItem.id) || (opItem.text && m.text === opItem.text));
      if (idx !== -1) {
        const [removed] = list.splice(idx, 1);
        applied.push({ op: "remove", id: removed.id, text: removed.text });
      }
      continue;
    }

    if (opItem.op === "update" && opItem.id) {
      const target = list.find((m) => m.id === opItem.id);
      if (target) {
        target.text = opItem.text;
        target.updatedAt = todayKey || target.updatedAt || "";
        applied.push({ op: "update", id: target.id, text: target.text });
        continue;
      }
    }

    // Add (with clean dedup against identical text)
    const dup = list.find((m) => m.text.toLowerCase() === opItem.text.toLowerCase());
    if (dup) {
      dup.updatedAt = todayKey || dup.updatedAt || "";
      continue;
    }
    const newMem = {
      id: `m${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 4)}`,
      text: opItem.text,
      updatedAt: todayKey || ""
    };
    list.unshift(newMem);
    applied.push({ op: "add", id: newMem.id, text: newMem.text });
  }

  return {
    nextMemories: list.slice(0, MAX_NAVI_MEMORIES),
    applied
  };
}

export function parseStructuredAssistantText(rawText) {
  const raw = String(rawText || "").trim();
  if (!raw) return { reply: "刚刚信号断了一下，再发一次？", proposals: [], memoryOps: [] };

  // 1. Primary format (Bridge V5 streaming): raw Markdown + optional <proposals>[...]</proposals> & <memory>[...]</memory>
  let proposals = [];
  let memoryOps = [];

  const propMatch = raw.match(/<proposals>\s*([\s\S]*?)\s*<\/proposals>/i);
  if (propMatch?.[1]) {
    try {
      const parsed = JSON.parse(propMatch[1].trim());
      proposals = normalizeProposals(Array.isArray(parsed) ? parsed : parsed?.proposals);
    } catch {
      proposals = [];
    }
  }

  const memMatch = raw.match(/<memory>\s*([\s\S]*?)\s*<\/memory>/i);
  if (memMatch?.[1]) {
    try {
      const parsed = JSON.parse(memMatch[1].trim());
      memoryOps = normalizeMemoryOps(Array.isArray(parsed) ? parsed : [parsed]);
    } catch {
      memoryOps = [];
    }
  }

  const stripped = stripHiddenTagsForStream(raw).trim();
  if (propMatch || memMatch) {
    return {
      reply: stripped || "收到。",
      proposals,
      memoryOps
    };
  }

  // 2. Backwards-compatible fallback if a model still replies with a JSON envelope
  const candidates = [raw];
  const fenceMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) candidates.push(fenceMatch[1].trim());
  const balanced = extractBalancedJson(raw);
  if (balanced) candidates.push(balanced);

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand);
      if (parsed && typeof parsed === "object" && typeof parsed.reply === "string" && parsed.reply.trim()) {
        return {
          reply: parsed.reply.trim(),
          proposals: normalizeProposals(parsed.proposals),
          memoryOps: normalizeMemoryOps(parsed.memory)
        };
      }
    } catch {
      // Try next candidate
    }
  }

  return { reply: stripped || raw, proposals: [], memoryOps: [] };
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

function normalizeSessionId(value) {
  return String(value || "").trim().replace(/[^A-Za-z0-9._:-]/g, "_").slice(0, 64);
}

function isT3Model(model) {
  const m = String(model || "").trim();
  return m === "t3" || m.startsWith("t3/");
}

async function callWebAI({ profileId, systemPrompt, messages, maxTokens, sessionId }) {
  const store = loadWebRawStore();
  const cfg = getWebProfileById(store, profileId);
  if (!cfg?.apiKey) {
    return { ok: false, error: "还没填 Key，点右上角 Navi 填一下。" };
  }
  if (!cfg.model) {
    return { ok: false, error: "还没选模型，点右上角 Navi 先点「检测模型」。" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  const startedAt = performance.now();
  const cleanSession = normalizeSessionId(sessionId);

  try {
    if (cfg.provider === "gemini") {
      const url = normalizeGeminiChatUrl(cfg.baseUrl, cfg.model);
      const body = {
        contents: messages.map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: String(m.content || "") }]
        })),
        generationConfig: {
          temperature: 0.6,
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
      temperature: 0.6,
      ...(maxTokens ? { max_tokens: maxTokens } : {})
    };

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`,
        ...(cleanSession && isT3Model(cfg.model) ? { "X-Navi-Session": cleanSession } : {})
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

function normalizeGeminiStreamUrl(baseUrl, model) {
  const clean = String(baseUrl || DEFAULT_PROVIDER_URLS.gemini).trim().replace(/\/+$/, "");
  const safeModel = encodeURIComponent(String(model || "").trim());
  if (/\/models\/[^/]+:streamGenerateContent/i.test(clean)) {
    return clean.includes("alt=sse") ? clean : `${clean}${clean.includes("?") ? "&" : "?"}alt=sse`;
  }
  if (/\/models\/[^/]+:generateContent$/i.test(clean)) {
    return clean.replace(/:generateContent$/i, ":streamGenerateContent?alt=sse");
  }
  if (/\/models$/i.test(clean)) return `${clean}/${safeModel}:streamGenerateContent?alt=sse`;
  return `${clean}/models/${safeModel}:streamGenerateContent?alt=sse`;
}

function extractTextField(val) {
  if (typeof val === "string") return val;
  if (Array.isArray(val)) return val.map((p) => (typeof p === "string" ? p : p?.text || "")).join("");
  return "";
}

async function callWebAIStream({ profileId, systemPrompt, messages, sessionId, contactId, threadId, newThread, ephemeral, model, signal, onDelta }) {
  const store = loadWebRawStore();
  const cfg = getWebProfileById(store, profileId);
  const effectiveModel = String(model || cfg?.model || "").trim();
  if (!cfg?.apiKey) {
    return { ok: false, error: "还没填 Key，去接口设置里填一下。" };
  }
  if (!effectiveModel) {
    return { ok: false, error: "还没选模型，去接口设置里先点「检测可用模型」。" };
  }

  const startedAt = performance.now();
  const cleanSession = normalizeSessionId(sessionId);
  const cleanContactId = normalizeSessionId(contactId);
  const cleanThreadId = normalizeSessionId(threadId);
  const timeoutController = new AbortController();
  const onExternalAbort = () => timeoutController.abort();
  if (signal?.aborted) {
    timeoutController.abort();
  } else {
    signal?.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => timeoutController.abort(), 120000);
  let rawReply = "";
  let thinkingText = "";
  let resolvedModel = effectiveModel;
  let resolvedThreadId = cleanThreadId || "";

  const emit = (contentDelta, thinkingDelta) => {
    if (contentDelta) rawReply += contentDelta;
    if (thinkingDelta) thinkingText += thinkingDelta;
    if ((contentDelta || thinkingDelta) && typeof onDelta === "function") {
      onDelta(contentDelta, thinkingDelta);
    }
  };

  try {
    let res;
    if (cfg.provider === "gemini") {
      const url = normalizeGeminiStreamUrl(cfg.baseUrl, cfg.model);
      const body = {
        contents: messages.map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: String(m.content || "") }]
        })),
        generationConfig: { temperature: 0.6 }
      };
      if (systemPrompt) {
        body.systemInstruction = { parts: [{ text: systemPrompt }] };
      }
      res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": cfg.apiKey
        },
        body: JSON.stringify(body),
        signal: timeoutController.signal
      });
    } else {
      const url = normalizeOpenAIChatUrl(cfg.baseUrl);
      const apiMessages = [];
      if (systemPrompt) apiMessages.push({ role: "system", content: systemPrompt });
      for (const m of messages) {
        apiMessages.push({
          role: m.role === "assistant" ? "assistant" : "user",
          content: String(m.content || "")
        });
      }
      res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${cfg.apiKey}`,
          ...(cleanSession && isT3Model(effectiveModel) ? { "X-Navi-Session": cleanSession } : {}),
          ...(cleanContactId && isT3Model(effectiveModel) ? { "X-T3-Contact-Id": cleanContactId } : {}),
          ...(cleanThreadId && isT3Model(effectiveModel) ? { "X-T3-Thread-Id": cleanThreadId } : {}),
          ...(newThread && isT3Model(effectiveModel) ? { "X-T3-New-Thread": "1" } : {}),
          ...(ephemeral && isT3Model(effectiveModel) ? { "X-Navi-Ephemeral": "1" } : {})
        },
        body: JSON.stringify({
          model: effectiveModel,
          messages: apiMessages,
          temperature: 0.6,
          stream: true
        }),
        signal: timeoutController.signal
      });
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      return { ok: false, error: friendlyWebFetchError(null, res.status, errText) };
    }
    const hdrTid = res.headers.get("X-T3-Thread-Id");
    if (hdrTid) resolvedThreadId = hdrTid;

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (!res.body || (!contentType.includes("text/event-stream") && contentType.includes("application/json"))) {
      const text = await res.text();
      const json = JSON.parse(text);
      if (cfg.provider === "gemini") {
        const parts = json?.candidates?.[0]?.content?.parts || [];
        for (const p of parts) {
          if (p?.thought) emit("", String(p.text || ""));
          else emit(String(p?.text || ""), "");
        }
      } else {
        resolvedModel = json?.model || cfg.model;
        const msg = json?.choices?.[0]?.message || {};
        emit(extractTextField(msg.content), extractTextField(msg.reasoning_content || msg.thinking || msg.reasoning));
      }
      return {
        ok: true,
        rawReply,
        thinkingText,
        model: resolvedModel,
        latencyMs: Math.round(performance.now() - startedAt)
      };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let streamError = null;

    const handleSseData = (payloadStr) => {
      if (!payloadStr || payloadStr === "[DONE]") return;
      let json;
      try {
        json = JSON.parse(payloadStr);
      } catch {
        return;
      }
      if (json?.error) {
        streamError = String(json.error?.message || json.error || "服务异常");
        return;
      }
      if (typeof json?.t3_thread_id === "string" && json.t3_thread_id.trim()) {
        resolvedThreadId = json.t3_thread_id.trim();
      }
      if (cfg.provider === "gemini") {
        const parts = json?.candidates?.[0]?.content?.parts || [];
        for (const p of parts) {
          if (!p?.text) continue;
          if (p.thought) emit("", String(p.text));
          else emit(String(p.text), "");
        }
        return;
      }
      if (json?.model) resolvedModel = json.model;
      const choice = json?.choices?.[0];
      const delta = choice?.delta || choice?.message;
      if (!delta) return;
      const cDelta = extractTextField(delta.content);
      const tDelta = extractTextField(delta.reasoning_content || delta.thinking || delta.reasoning);
      emit(cDelta, tDelta);
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(":")) continue;
        if (trimmed.startsWith("data:")) {
          handleSseData(trimmed.slice(5).trim());
          if (streamError) break;
        }
      }
      if (streamError) {
        try { await reader.cancel(); } catch {}
        break;
      }
    }
    if (!streamError && buffer.trim().startsWith("data:")) {
      handleSseData(buffer.trim().slice(5).trim());
    }
    if (streamError) {
      return { ok: false, error: streamError };
    }

    return {
      ok: true,
      rawReply,
      thinkingText,
      model: resolvedModel,
      threadId: resolvedThreadId || null,
      latencyMs: Math.round(performance.now() - startedAt)
    };
  } catch (err) {
    if (err?.name === "AbortError") {
      const userCancelled = Boolean(signal?.aborted);
      return {
        ok: false,
        cancelled: userCancelled,
        timedOut: !userCancelled,
        error: userCancelled ? "已停止生成" : "请求超时，稍后再试。"
      };
    }
    return { ok: false, error: friendlyWebFetchError(err) };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onExternalAbort);
  }
}

export function buildNaviSystemPrompt(snapshot) {
  const slotNames = (snapshot.remainingSlots || []).map((s) => `${s.id}(${s.label})`).join("、") || "evening(晚上)";
  const lines = [
    "你是「Navi」，用户的日常规划与学习搭档。始终使用简体中文，禁止使用任何 emoji。",
    "沟通风格：",
    "1. 语气温暖、真诚、鼓励式，像靠谱朋友兼 Notion AI 助手；正常自然篇幅交流，不必刻意压短，不要冷漠或说教。",
    "2. 动机驱动 + 小步拆解 + 控制认知负荷：面对复习或课程作业（如 CS61C、CS188、期末周），拆成颗粒度细、做完马上有正反馈的小步骤；每轮聚焦 1~2 个立刻能动手的下一步，不一口气扔出压垮人的长清单。",
    "3. 信息清晰、直接讲透：给出建议、拆解或概念讲解时，先用通俗的话讲明「为什么先做这一步、具体怎么做」，再自然收尾问一句确认或想法。学习和打游戏、出门放松完全可以并存。做阶段复盘时界面会自动画五维雷达与柱条，无需重复罗列原始五维数值字符串。",
    "4. 输出格式（支持实时流式，直接写 Markdown 正文，不要把正文包进 JSON！）：",
    "   - 直接输出自然流畅的标准 Markdown 回复（支持加粗、小标题、列表、行内代码）。",
    "   - 仅当给出可一键采纳的具体动作建议时，在回复最末尾另起一行附加：",
    '     <proposals>[{"id":"p1","type":"addSlotTask","slotId":"afternoon","title":"具体小步骤(16字内)","locationId":"可选","locationName":"可选","stat":"study|engineering|fitness|explore|life","points":2}]</proposals>',
    "     proposals 最多 4 条；也支持 addQuestSubtask（questId/title/target/unit，往课程或目标里追加子项）、openMap（locationId/locationName/title）、openQuest（questId/title）。纯闲聊或复盘不需要输出 <proposals>。",
    "   - 长期记忆自动维护（仅当用户在对话中透露了值得跨对话记住的新事实、新课程、个人偏好，或推翻了旧记忆时，才在回复最末尾附加）：",
    '     <memory>[{"op":"add","text":"极简事实或偏好(30字内)"},{"op":"update","id":"已有记忆id","text":"更新后内容"},{"op":"remove","id":"过期记忆id"}]</memory>',
    "     不要重复记住已经存在「Navi 长期记忆」或「在学课程」里的内容。",
    "",
    "=== Navi 长期记忆（跨对话画像，直接默认已知，绝不要反问确认） ===",
    snapshot.memoriesSummary || "暂无自定义记忆",
    "",
    "=== 近期跨对话摘要 ===",
    snapshot.recentThreadsSummary || "无",
    "",
    "=== 此刻真实状态（北京时间） ===",
    `时间：${snapshot.dateKey} ${snapshot.weekday} ${snapshot.timeHHMM}（当前：${snapshot.currentSlotLabel}；剩余可排：${slotNames}）`,
    `长沙天气：${snapshot.weatherLabel}${snapshot.weatherTemp !== null ? ` ${snapshot.weatherTemp}°C` : ""}`,
    `在学课程（用户正在修/自学的课程清单，直接作为已知事实）：\n${snapshot.coursesSummary || "暂无"}`,
    `个人目标（非课程长期习惯）：\n${snapshot.goalsSummary || "暂无"}`,
    `目标与考试倒计时（DDL）：\n${snapshot.palacesSummary || "暂无"}`,
    `今日课表与安排：\n${snapshot.todaySlotsSummary || "暂无"}`,
    `苹果提醒事项：\n${snapshot.remindersSummary || "无"}`,
    `已归档课程/目标：\n${snapshot.archivedQuestsSummary || "无"}`,
    `近7天行动足迹：\n${snapshot.recentLogsSummary || "暂无记录"}`,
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
  const isReview = /复盘|总结|结算/.test(userText || "");
  const wantsGame = /游戏|玩|放松|打|摸鱼|吃/.test(userText || "");

  if (isReview) {
    const logHint = snapshot.recentLogsSummary && snapshot.recentLogsSummary !== "暂无记录"
      ? "这几天已经攒下实打实的推进记录，节奏很稳。"
      : "这周刚起步，先别给自己太高压力，挑一件最轻松的先动起来就行。";
    const nextHint = topQuest
      ? `从「**${topQuest.title}**」挑 1 个 30 分钟就能验收的小步骤开局，拿到正反馈再决定要不要加码。`
      : "挑一门最临近的考试，先拆出 2 个最小复习动作就行。";
    return {
      reply: `### 阶段小结\n\n${logHint}\n\n- **下一步**：${nextHint}`,
      proposals: [],
      isOffline: true
    };
  }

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
      title: "专业课 40 分钟微步骤推进",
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
    title: wantsGame ? "放心开黑 90 分钟" : "回寝室彻底放松一会",
    locationId: "dorm",
    locationName: "宿舍",
    stat: "life",
    points: 2,
    accepted: false
  });

  const lead = snapshot.rainBonus
    ? `外面在下雨，正好先在室内用一个小步骤打开状态。`
    : `${primarySlot.label}精力还不错，我们把最想推的事拆小一点，先拿一个稳稳的正反馈。`;
  const reply = `${lead}\n\n- **第一步**：${primarySlot.label}先完成一小块核心交付，控制住认知负荷，不用一口气全干完。\n- **第二步**：${laterSlot.label}光明正大留出来放松，拿完今日份就不内耗。\n\n下面点一下就能直接排进今日时段，你觉得这个节奏顺手吗？`;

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
  const pendingStreamDeltas = new Map();
  const pendingBridgeRequests = new Map();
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

    onNativeEvent("aiChatDelta", (payload) => {
      const reqId = payload?.requestId;
      const handler = reqId ? pendingStreamDeltas.get(reqId) : null;
      if (handler) {
        handler(String(payload.delta || ""), String(payload.thinkingDelta || ""));
      }
    });

    onNativeEvent("aiChatResult", (payload) => {
      const reqId = payload?.requestId;
      if (reqId) pendingStreamDeltas.delete(reqId);
      const resolve = reqId ? pendingChats.get(reqId) : null;
      if (resolve) {
        pendingChats.delete(reqId);
        resolve(payload);
      }
    });

    onNativeEvent("aiBridgeResult", (payload) => {
      const reqId = payload?.requestId;
      const resolve = reqId ? pendingBridgeRequests.get(reqId) : null;
      if (resolve) {
        pendingBridgeRequests.delete(reqId);
        resolve(payload);
      }
    });
  }

  async function t3Request(method, relPath, body = null) {
    const requestId = `br-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    if (isNativeIOS()) {
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (pendingBridgeRequests.has(requestId)) {
            pendingBridgeRequests.delete(requestId);
            resolve({ ok: false, status: 504, error: "桥接请求超时" });
          }
        }, 27000);
        pendingBridgeRequests.set(requestId, (payload) => {
          clearTimeout(timer);
          resolve(payload || { ok: false, status: 500, error: "桥接请求失败" });
        });
        sendNativeBridgeRequest({
          requestId,
          method,
          path: relPath,
          ...(body && method !== "GET" && method !== "DELETE" ? { body } : {})
        });
      });
    }

    const store = loadWebRawStore();
    const cfg = getWebProfileById(store, null);
    if (!cfg || cfg.provider !== "openai" || !cfg.apiKey) {
      return { ok: false, status: 400, error: "请先配置并启用 Navi 桥接接口" };
    }
    const base = normalizeOpenAIModelsUrl(cfg.baseUrl).replace(/\/models$/i, "");
    const url = `${base}${relPath}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
      const res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          ...(body && method !== "GET" && method !== "DELETE" ? { "Content-Type": "application/json" } : {})
        },
        ...(body && method !== "GET" && method !== "DELETE" ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          data,
          error: data?.error?.message || `请求失败（HTTP ${res.status}）`
        };
      }
      return { ok: true, status: res.status, data };
    } catch (err) {
      return { ok: false, status: 0, error: err?.name === "AbortError" ? "请求超时" : friendlyWebFetchError(err) };
    } finally {
      clearTimeout(timer);
    }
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
          const timer = setTimeout(() => {
            const idx = saveResolvers.indexOf(wrapped);
            if (idx !== -1) {
              saveResolvers.splice(idx, 1);
              resolve({ ok: false, error: "原生配置保存超时" });
            }
          }, 5000);
          const wrapped = (val) => {
            clearTimeout(timer);
            resolve(val);
          };
          saveResolvers.push(wrapped);
          saveNativeAIConfig(configInput);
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
          const timer = setTimeout(() => {
            const idx = saveResolvers.indexOf(wrapped);
            if (idx !== -1) {
              saveResolvers.splice(idx, 1);
              resolve({ ok: false, error: "删除超时" });
            }
          }, 5000);
          const wrapped = (val) => {
            clearTimeout(timer);
            resolve(val);
          };
          saveResolvers.push(wrapped);
          deleteNativeAIProfile(id);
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
          const timer = setTimeout(() => {
            if (pendingModels.has(requestId)) {
              pendingModels.delete(requestId);
              resolve({ requestId, ok: false, models: [], error: "拉取模型超时（45秒）" });
            }
          }, 47000);
          pendingModels.set(requestId, (payload) => {
            clearTimeout(timer);
            resolve(payload);
          });
          fetchNativeAIModels(requestId, profileId);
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
          const timer = setTimeout(() => {
            if (pendingTests.has(requestId)) {
              pendingTests.delete(requestId);
              resolve({ ok: false, error: "测试连接超时（120秒）" });
            }
          }, 125000);
          pendingTests.set(requestId, (payload) => {
            clearTimeout(timer);
            resolve(payload);
          });
          testNativeAIConnection(requestId, profileId);
        });
      }
      const res = await callWebAI({
        profileId,
        systemPrompt: "Reply with OK only.",
        messages: [{ role: "user", content: "OK?" }],
        maxTokens: 10,
        sessionId: "p5-conn-test"
      });
      if (!res.ok) return { requestId, ok: false, error: res.error };
      return { requestId, ok: true, latencyMs: res.latencyMs, model: res.model };
    },

    listT3Contacts() {
      return t3Request("GET", "/t3/contacts");
    },

    createT3Contact(input) {
      return t3Request("POST", "/t3/contacts", input);
    },

    updateT3Contact(id, patch) {
      return t3Request("PATCH", `/t3/contacts/${encodeURIComponent(id)}`, patch);
    },

    deleteT3Contact(id) {
      return t3Request("DELETE", `/t3/contacts/${encodeURIComponent(id)}`);
    },

    browseT3Fs(dirPath = "") {
      const q = dirPath ? `?path=${encodeURIComponent(dirPath)}` : "";
      return t3Request("GET", `/t3/fs${q}`);
    },

    mkdirT3Fs(parentPath, name) {
      return t3Request("POST", "/t3/fs/mkdir", { parentPath, name });
    },

    listT3Threads(contactId = "futaba") {
      return t3Request("GET", `/t3/threads?contactId=${encodeURIComponent(contactId)}`);
    },

    getT3Thread(contactId, threadId, limit = 50) {
      const q = `?contactId=${encodeURIComponent(contactId || "futaba")}&messages=${encodeURIComponent(String(limit))}`;
      return t3Request("GET", `/t3/threads/${encodeURIComponent(threadId)}${q}`);
    },

    hideT3Thread(contactId, threadId) {
      const q = `?contactId=${encodeURIComponent(contactId || "futaba")}`;
      return t3Request("DELETE", `/t3/threads/${encodeURIComponent(threadId)}${q}`);
    },

    dispatchT3Message(payload) {
      return t3Request("POST", "/t3/send", payload);
    },

    listT3Skills(contactId = "futaba") {
      return t3Request("GET", `/t3/skills?contactId=${encodeURIComponent(contactId)}`);
    },

    getT3DailyMission() {
      return t3Request("GET", "/t3/daily-mission");
    },

    chatStream({ systemPrompt, messages, sessionId, contactId, threadId, newThread = false, ephemeral = false, model, onDelta }) {
      const requestId = `cs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const cleanSession = normalizeSessionId(sessionId);
      const cleanContactId = normalizeSessionId(contactId);
      const cleanThreadId = normalizeSessionId(threadId);
      const cleanModel = String(model || "").trim();
      if (isNativeIOS()) {
        const promise = new Promise((resolve) => {
          const timer = setTimeout(() => {
            if (pendingChats.has(requestId)) {
              pendingChats.delete(requestId);
              pendingStreamDeltas.delete(requestId);
              cancelNativeAIChat(requestId);
              resolve({ ok: false, timedOut: true, error: "回复超时（120秒），请稍后再试。" });
            }
          }, 130000);
          if (typeof onDelta === "function") {
            pendingStreamDeltas.set(requestId, onDelta);
          }
          pendingChats.set(requestId, (payload) => {
            clearTimeout(timer);
            pendingStreamDeltas.delete(requestId);
            if (!payload?.ok) {
              resolve({
                ok: false,
                cancelled: Boolean(payload?.cancelled),
                error: payload?.error || "Navi 暂时没回信"
              });
              return;
            }
            const rawText = typeof payload.rawReply === "string" ? payload.rawReply : String(payload.reply || "");
            const parsed = parseStructuredAssistantText(rawText);
            const fallbackProps = normalizeProposals(payload.proposals);
            resolve({
              ok: true,
              reply: parsed.reply,
              proposals: parsed.proposals.length ? parsed.proposals : fallbackProps,
              memoryOps: parsed.memoryOps || [],
              thinkingText: String(payload.thinkingText || "").trim(),
              threadId: payload.threadId || cleanThreadId || null
            });
          });
          sendNativeAIChatStream({
            requestId,
            systemPrompt,
            messages,
            ...(cleanSession ? { sessionId: cleanSession } : {}),
            ...(cleanContactId ? { contactId: cleanContactId } : {}),
            ...(cleanThreadId ? { threadId: cleanThreadId } : {}),
            ...(newThread ? { newThread: true } : {}),
            ...(ephemeral ? { ephemeral: true } : {}),
            ...(cleanModel ? { model: cleanModel } : {})
          });
        });
        return {
          promise,
          cancel() {
            cancelNativeAIChat(requestId);
          }
        };
      }

      const controller = new AbortController();
      const promise = callWebAIStream({
        systemPrompt,
        messages,
        sessionId: cleanSession,
        contactId: cleanContactId,
        threadId: cleanThreadId,
        newThread,
        ephemeral,
        model: cleanModel,
        signal: controller.signal,
        onDelta
      }).then((res) => {
        if (!res.ok) {
          return {
            ok: false,
            cancelled: Boolean(res.cancelled),
            timedOut: Boolean(res.timedOut),
            error: res.error
          };
        }
        const parsed = parseStructuredAssistantText(res.rawReply);
        return {
          ok: true,
          reply: parsed.reply,
          proposals: parsed.proposals,
          memoryOps: parsed.memoryOps || [],
          thinkingText: String(res.thinkingText || "").trim(),
          threadId: res.threadId || cleanThreadId || null
        };
      });
      return {
        promise,
        cancel() {
          controller.abort();
        }
      };
    },

    async chat({ systemPrompt, messages, sessionId }) {
      const requestId = `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const cleanSession = normalizeSessionId(sessionId);
      if (isNativeIOS()) {
        return new Promise((resolve) => {
          const timer = setTimeout(() => {
            if (pendingChats.has(requestId)) {
              pendingChats.delete(requestId);
              resolve({ ok: false, error: "请求超时，稍后再试。" });
            }
          }, 125000);
          pendingChats.set(requestId, (payload) => {
            clearTimeout(timer);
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
          sendNativeAIChat({
            requestId,
            systemPrompt,
            messages,
            ...(cleanSession ? { sessionId: cleanSession } : {})
          });
        });
      }

      const res = await callWebAI({ systemPrompt, messages, sessionId: cleanSession });
      if (!res.ok) return { ok: false, error: res.error };
      const parsed = parseStructuredAssistantText(res.rawReply);
      return { ok: true, reply: parsed.reply, proposals: parsed.proposals };
    }
  };
}
