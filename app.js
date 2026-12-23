import { renderMapSvg, resetMapCamera, getMapViewportCenterWorld } from "./map-svg.js";
import {
  DEFAULT_PROVIDER_URLS,
  MAX_CONTEXT_MESSAGES,
  MAX_NAVI_MEMORIES,
  createEmptyThread,
  deriveThreadTitle,
  deriveThreadDigest,
  loadSnsThreads,
  saveSnsThreads,
  buildBoundedContextMessages,
  stripHiddenTagsForStream,
  applyMemoryOps,
  parseStructuredAssistantText,
  buildNaviSystemPrompt,
  buildLocalDemoResponse,
  createAIClient
} from "./sns-ai.js";
import {
  isNativeIOS,
  haptic,
  setNativeSnsSelectionState,
  notifyReady,
  requestCalendarStatus,
  requestCalendarAndFetch,
  fetchCalendarDay,
  createNativeCalendarEvent,
  requestRemindersStatus,
  requestRemindersAndFetch,
  fetchReminders,
  setNativeReminderCompleted,
  requestNotificationsStatus,
  requestAndScheduleNotifications,
  clearNativeNotifications,
  syncStateMirror,
  requestSyncConfig,
  pairNativeSync,
  clearNativeSync,
  runNativeSync,
  onNativeEvent
} from "./native-bridge.js";

const STORAGE_KEY = "p5-phone-state-v4";
const LEGACY_KEYS = ["p5-phone-state-v3"];

const WEEKDAY_FULL = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];
const WEEKDAY_KANJI = ["日", "月", "火", "水", "木", "金", "土"];
const SLOT_EN_DISPLAY = {
  morning: "Morning",
  lunch: "Lunchtime",
  afternoon: "Afternoon",
  evening: "Evening"
};

const STAT_META = [
  { id: "study", label: "学业" },
  { id: "engineering", label: "工程" },
  { id: "fitness", label: "体能" },
  { id: "explore", label: "探索" },
  { id: "life", label: "生活" }
];

const STAT_ICON_PATHS = {
  study: "M208,24H72A32,32,0,0,0,40,56V224a8,8,0,0,0,8,8H192a8,8,0,0,0,0-16H56a16,16,0,0,1,16-16H208a8,8,0,0,0,8-8V32A8,8,0,0,0,208,24ZM120,40h48v72L144,94,120,112Z",
  engineering: "M216,130.16q.06-2.16,0-4.32l14.92-18.64a8,8,0,0,0,1.48-7.06,107.6,107.6,0,0,0-10.88-26.25,8,8,0,0,0-6-3.93l-23.72-2.64q-1.48-1.56-3-3L186,40.54a8,8,0,0,0-3.94-6,107.29,107.29,0,0,0-26.25-10.86,8,8,0,0,0-7.06,1.48L130.16,40Q128,40,125.84,40L107.2,25.11a8,8,0,0,0-7.06-1.48A107.6,107.6,0,0,0,73.89,34.51a8,8,0,0,0-3.93,6L67.32,64.27q-1.56,1.49-3,3L40.54,70a8,8,0,0,0-6,3.94,107.71,107.71,0,0,0-10.87,26.25,8,8,0,0,0,1.49,7.06L40,125.84q-.06,2.16,0,4.32L25.11,148.8a8,8,0,0,0-1.48,7.06,107.6,107.6,0,0,0,10.88,26.25,8,8,0,0,0,6,3.93l23.72,2.64q1.49,1.56,3,3L70,215.46a8,8,0,0,0,3.94,6,107.71,107.71,0,0,0,26.25,10.87,8,8,0,0,0,7.06-1.49L125.84,216q2.16.06,4.32,0l18.64,14.92a8,8,0,0,0,7.06,1.48,107.21,107.21,0,0,0,26.25-10.88,8,8,0,0,0,3.93-6l2.64-23.72q1.56-1.48,3-3L215.46,186a8,8,0,0,0,6-3.94,107.71,107.71,0,0,0,10.87-26.25,8,8,0,0,0-1.49-7.06ZM128,168a40,40,0,1,1,40-40A40,40,0,0,1,128,168Z",
  fitness: "M215.79,118.17a8,8,0,0,0-5-5.66L153.18,90.9l14.66-73.33a8,8,0,0,0-13.69-7l-112,120a8,8,0,0,0,3,13l57.63,21.61L88.16,238.43a8,8,0,0,0,13.69,7l112-120A8,8,0,0,0,215.79,118.17Z",
  explore: "M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm51.58,57.79-32,64a8.08,8.08,0,0,1-3.58,3.58l-64,32a8,8,0,0,1-10.74-10.74l32-64a8.08,8.08,0,0,1,3.58-3.58l64-32a8,8,0,0,1,10.74,10.74Z",
  life: "M80,56V24a8,8,0,0,1,16,0V56a8,8,0,0,1-16,0Zm40,8a8,8,0,0,0,8-8V24a8,8,0,0,0-16,0V56A8,8,0,0,0,120,64Zm32,0a8,8,0,0,0,8-8V24a8,8,0,0,0-16,0V56A8,8,0,0,0,152,64Zm96,56v8a40,40,0,0,1-37.51,39.91,96.59,96.59,0,0,1-27,40.09H208a8,8,0,0,1,0,16H32a8,8,0,0,1,0-16H56.54A96.3,96.3,0,0,1,24,136V88a8,8,0,0,1,8-8H208A40,40,0,0,1,248,120Zm-16,0a24,24,0,0,0-16-22.62V151A24,24,0,0,0,232,128Z"
};

const SLOT_ICON_PATHS = {
  morning: "M120,40V16a8,8,0,0,1,16,0V40a8,8,0,0,1-16,0Zm72,88a64,64,0,1,1-64-64A64.07,64.07,0,0,1,192,128Zm-136,0a72,72,0,0,1,.45-8H32a8,8,0,0,0,0,16H56.45A72,72,0,0,1,56,128Zm168-8H199.55a72,72,0,0,1,0,16H224a8,8,0,0,0,0-16ZM60.06,71.37a8,8,0,0,0,11.31-11.31L54.4,43.09A8,8,0,0,0,43.09,54.4ZM190.29,77a8,8,0,0,0,5.65-2.34l17-17a8,8,0,0,0-11.31-11.31l-17,17A8,8,0,0,0,190.29,77ZM24,192a8,8,0,0,0,8,8H224a8,8,0,0,0,0-16H32A8,8,0,0,0,24,192Z",
  lunch: "M224,104h-8.37l16.71-45.28a8,8,0,1,0-15-5.54L198.6,104H32a8,8,0,0,0-8,8,104.22,104.22,0,0,0,56,92.34V216a8,8,0,0,0,8,8h80a8,8,0,0,0,8-8V204.34A104.22,104.22,0,0,0,232,112,8,8,0,0,0,224,104Z",
  afternoon: "M120,40V16a8,8,0,0,1,16,0V40a8,8,0,0,1-16,0Zm8,24a64,64,0,1,0,64,64A64.07,64.07,0,0,0,128,64ZM58.34,69.66A8,8,0,0,0,69.66,58.34l-16-16A8,8,0,0,0,42.34,53.66Zm0,116.68-16,16a8,8,0,0,0,11.32,11.32l16-16a8,8,0,0,0-11.32-11.32ZM192,72a8,8,0,0,0,5.66-2.34l16-16a8,8,0,0,0-11.32-11.32l-16,16A8,8,0,0,0,192,72Zm5.66,114.34a8,8,0,0,0-11.32,11.32l16,16a8,8,0,0,0,11.32-11.32ZM48,128a8,8,0,0,0-8-8H16a8,8,0,0,0,0,16H40A8,8,0,0,0,48,128Zm80,80a8,8,0,0,0-8,8v24a8,8,0,0,0,16,0V216A8,8,0,0,0,128,208Zm112-88H216a8,8,0,0,0,0,16h24a8,8,0,0,0,0-16Z",
  evening: "M235.54,150.21a104.84,104.84,0,0,1-37,52.91A104,104,0,0,1,32,120,103.09,103.09,0,0,1,52.88,57.48a104.84,104.84,0,0,1,52.91-37,8,8,0,0,1,10,10,88.08,88.08,0,0,0,109.8,109.8,8,8,0,0,1,10,10Z"
};

function solidIconSvg(pathD, className = "") {
  return `<svg class="${className}" viewBox="0 0 256 256" aria-hidden="true"><path fill="currentColor" d="${pathD}"/></svg>`;
}

const DEFAULT_STATE = {
  schemaVersion: 4,
  stats: { study: 6, engineering: 8, fitness: 2, explore: 4, life: 4 },
  visits: { dorm: 1, "academic-ab": 1 },
  // User-editable unlocked map locations (seeded from locations.json)
  locations: null,
  // User-editable map options per locationId (seeded from locations.json)
  locationActivities: null,
  // User-editable quests (seeded from quests.json)
  quests: null,
  // User-editable Palace / Exam countdown queue (seeded from schedule.json countdown)
  palaces: null,
  // ChatGPT-style cross-thread atomic memories for Navi (max 30 items)
  naviMemories: [],
  // dayKey ("YYYY-MM-DD") -> { [slotId]: { items: [{ id, text, locationId?, locationName?, stat?, points?, done, xpGranted? }] } }
  days: {},
  logs: []
};

let scheduleData = null;
let locationsData = null;
let landmarksCatalog = null;
let landmarkSizesMap = {};
let questsData = null;
let appState = loadState();
let currentView = "today";
let viewingDateKey = "";
let mockHourOverride = null; // optional ?hour=12 for preview/testing only
let lastClockSignature = "";

let selectedLocationId = null;
let selectedActivityId = null;
let pendingSlotId = null;
let showPastSlots = false;
let inlineAddingSlotId = null;

// Map option, unlock & icon editor state
let isAddingLocationOpt = false;
let isManagingLocationOpts = false;
let isPickingSheetIcon = false;
let sheetIconCategory = "food";
let deleteLocationArmed = false;
let newOptStat = "";

let isUnlockingLocation = false;
let unlockCoords = null;
let unlockRegion = "campus";
let unlockIconCategory = "food";
let unlockSelectedSticker = "food-burger";
let justUnlockedLocationId = null;
let justUnlockedTimer = null;

// Quest subpage state
let showArchivedQuests = false;
let activeQuestId = null;
let isEditingQuest = false;
let isCreatingQuest = false;
let deleteConfirmArmed = false;
let editDraftStat = "engineering";
let editDraftKind = "course";
let toastTimer = null;

// Cloud Sync / MCP state (unified SQLite sync for iOS Native Shell & Web)
const SYNC_META_KEY = "p5-phone-sync-v1";
const syncMeta = (() => {
  try {
    const parsed = JSON.parse(localStorage.getItem(SYNC_META_KEY) || "{}");
    return {
      version: Math.max(0, Number(parsed.version) || 0),
      dirty: Boolean(parsed.dirty),
      lastSyncAt: Number(parsed.lastSyncAt) || 0,
      serverUrl: String(parsed.serverUrl || ""),
      webToken: String(parsed.webToken || "")
    };
  } catch {
    return { version: 0, dirty: false, lastSyncAt: 0, serverUrl: "", webToken: "" };
  }
})();
let nativeSyncConfig = { configured: false, serverUrl: "", hasToken: false, lastSyncAt: 0 };
let isWebCookieSyncActive = false;
let isPrivateScheduleLoaded = false;
let hasExistingLocalState = (() => {
  try {
    return Boolean(localStorage.getItem(STORAGE_KEY) || LEGACY_KEYS.some((k) => localStorage.getItem(k)));
  } catch {
    return false;
  }
})();
let hasBootSyncedNative = false;
let isCloudSyncing = false;
let syncQueued = false;
let syncReqSeq = 0;
let isCloudPairing = false;
let localEditSeq = 0;
let syncStatusText = "";
let syncStatusKind = ""; // "" | "ok" | "err"
let syncDebounceTimer = null;
let pendingAckInboxIds = [];
const pendingNativeSyncReqs = new Map();
const pendingNativePairReqs = new Map();

function persistSyncMeta() {
  try {
    localStorage.setItem(SYNC_META_KEY, JSON.stringify({
      version: syncMeta.version,
      dirty: syncMeta.dirty,
      lastSyncAt: syncMeta.lastSyncAt,
      serverUrl: syncMeta.serverUrl,
      webToken: syncMeta.webToken
    }));
  } catch {
    // Ignore quota errors
  }
}

function isCloudSyncEnabled() {
  if (isNativeIOS()) return Boolean(nativeSyncConfig.configured);
  if (isWebCookieSyncActive) return true;
  return Boolean(syncMeta.serverUrl && syncMeta.webToken);
}

// Native iOS Calendar, Reminders & Notifications state (populated only inside iOS WKWebView)
let nativeCalendarStatus = "notDetermined";
const nativeCalendarByDate = Object.create(null);
let nativeRemindersStatus = "notDetermined";
let nativeRemindersItems = [];
let showRemindersInbox = false;
let nativeNotificationsStatus = "notDetermined";
let nativeNotificationsCount = 0;

// Changsha real-time weather state (Open-Meteo, zero API key)
const WEATHER_CACHE_KEY = "p5-phone-weather-v1";
let currentWeather = { kind: "sun", temp: null, label: "晴" };
let mockWeatherOverride = null;

const SNS_AVATAR_KEY = "p5-phone-navi-avatar-v1";
let customNaviAvatar = (() => {
  try {
    return localStorage.getItem(SNS_AVATAR_KEY) || "";
  } catch {
    return "";
  }
})();

const SNS_CONTACTS_CACHE_KEY = "p5-phone-sns-contacts-v1";
const SNS_ACTIVE_CONTACT_KEY = "p5-phone-sns-active-contact-v1";
const DEFAULT_T3_MODEL_LIST = [
  "t3/default",
  "t3/antigravity/gemini-helium",
  "t3/antigravity/gemini-4-hydrogen",
  "t3/antigravity/gemini-4-neon",
  "t3/codex/gpt-6.2-sol",
  "t3/claudeAgent/claude-sonnet-5-5"
];

let avatarsCatalog = [];
let snsEnvironment = { id: "local", name: "Mac" };
let snsAvailableT3Models = [...DEFAULT_T3_MODEL_LIST];
let snsContacts = (() => {
  try {
    const raw = localStorage.getItem(SNS_CONTACTS_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed) && parsed.length > 0) return parsed;
  } catch {}
  return [
    {
      id: "futaba",
      name: "双叶",
      subtitle: "生活与学习",
      avatar: "futaba",
      environmentId: "local",
      projectPath: "",
      model: "t3/default",
      builtIn: true,
      isNavi: true
    }
  ];
})();
let activeContactId = (() => {
  try {
    const saved = localStorage.getItem(SNS_ACTIVE_CONTACT_KEY) || "futaba";
    return snsContacts.some((c) => c.id === saved) ? saved : "futaba";
  } catch {
    return "futaba";
  }
})();
let snsSwipedThreadId = null; // threadId currently swiped open for delete inside Sidebar 1
let snsRemoteThreadsByContact = {};
let snsRemoteThreadsLoadingByContact = {};
let snsRemoteThreadsSeqByContact = {};
let snsOpenRemoteSeq = 0;
let snsSyncingThreadId = null;
let snsBrowserSeq = 0;
let isSnsDispatching = false;
let snsPollTimer = null;
let snsRunClockTimer = null;
let snsPollInFlight = false;
let snsSkillsByContact = {};
let snsSkillPickerState = null; // { trigger, start, end, query, items, selectedIdx }
let isSnsModelPopoverOpen = false;
let snsPendingQuotes = []; // [{ id, msgId, role, senderName, text, comment }]
let snsSelectionDraft = null; // { senderName, text, rect }
let snsSelectionTimer = null;
let snsLastNativeSelectionActive = false;
let snsQuoteAnnoDraft = null; // { mode: "add" | "edit", quoteId, msgId, role, senderName, text, comment }
let isSnsSideChatOpen = false;
let snsSideChatState = {
  quoteSender: "",
  quoteText: "",
  messages: [],
  busy: false,
  streamCancel: null
};
const DAILY_MISSION_CACHE_KEY = "p5-phone-daily-mission-v1";
const SNS_LAB_STORAGE_KEY = "p5-phone-lab-sns-v1";
let isSnsLabEnabled = (() => {
  try {
    return localStorage.getItem(SNS_LAB_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
})();
let dailyMissionCache = (() => {
  try {
    const parsed = JSON.parse(localStorage.getItem(DAILY_MISSION_CACHE_KEY) || "null");
    if (parsed && typeof parsed === "object" && (parsed.main || parsed.sub)) {
      return parsed;
    }
  } catch {}
  return null;
})();
let dailyMissionSyncInFlight = false;
let hasSyncedStateOnce = false;

const FALLBACK_SNS_SKILLS = [
  { name: "grill", description: "分轮追问计划、决定或想法，先把关键未知暴露出来", scope: "project" },
  { name: "de-slop", description: "给做好的界面去 AI 味、截图复查并做减法", scope: "project" },
  { name: "prove-it", description: "拿真实测试与运行证据验收，而不是口头说做好了", scope: "project" },
  { name: "self-review", description: "派独立只读子代理对照 AGENTS.md 与 DESIGN.md 自审", scope: "project" },
  { name: "tidy", description: "整理项目、去重规矩、清死代码与瘦身", scope: "project" },
  { name: "architect", description: "比较两三套技术选型与部署方案并给出推荐", scope: "project" }
];
let snsContactsLoadedFromBridge = false;
let snsContactModalMode = null; // null | "add" | "edit"
let snsEditingContactId = null;
let snsDraftAvatarId = "makoto";
let snsBrowserState = { currentPath: "", parentPath: null, roots: [], entries: [] };

function getAvatarFileById(avatarId) {
  const hit = (avatarsCatalog || []).find((a) => a.id === avatarId);
  if (hit?.file) return `./${hit.file}`;
  if (avatarId && /^[a-z0-9_-]{1,32}$/.test(avatarId)) {
    return `./assets/avatars/${avatarId}.png`;
  }
  return "./assets/avatars/futaba.png";
}

function getActiveContact() {
  return snsContacts.find((c) => c.id === activeContactId) || snsContacts[0] || {
    id: "futaba",
    name: "双叶",
    subtitle: "生活与学习",
    avatar: "futaba",
    environmentId: "local",
    projectPath: "",
    model: "t3/default",
    builtIn: true,
    isNavi: true
  };
}

function getContactAvatarSrc(contact = getActiveContact()) {
  if (contact?.isNavi && customNaviAvatar) return customNaviAvatar;
  return getAvatarFileById(contact?.avatar || "futaba");
}

function saveSnsContactsCache() {
  try {
    localStorage.setItem(SNS_CONTACTS_CACHE_KEY, JSON.stringify(snsContacts));
    localStorage.setItem(SNS_ACTIVE_CONTACT_KEY, activeContactId);
  } catch {}
}

function getNaviAvatarSrc() {
  return customNaviAvatar || "./assets/avatars/futaba.png";
}

function syncNaviAvatarImgs() {
  const naviSrc = getNaviAvatarSrc();
  const activeSrc = getContactAvatarSrc();
  document.querySelectorAll(".sys-avatar-thumb, .sns-mem-avatar").forEach((img) => {
    img.src = naviSrc;
  });
  document.querySelectorAll(".sns-top-avatar").forEach((img) => {
    img.src = activeSrc;
  });
}

function cropAvatarFileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const size = 256;
        const side = Math.min(img.width, img.height);
        const sx = Math.floor((img.width - side) / 2);
        const sy = Math.floor((img.height - side) / 2);
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        resolve(canvas.toDataURL("image/jpeg", 0.88));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// P5 SNS (Navi) Multi-Profile & Multi-Thread state
let snsThreadStore = loadSnsThreads();
let snsAIStore = {
  activeProfileId: "default",
  profiles: [
    {
      id: "default",
      name: "默认接口",
      provider: "openai",
      baseUrl: "",
      model: "",
      cachedModels: [],
      hasApiKey: false,
      apiKeyMasked: ""
    }
  ]
};
let settingsReturnView = "status";
let settingsPage = "home"; // "home" | "api-list" | "api-edit" | "ios" | "backup"
let showSnsModelsPicker = false;
let snsEditingProfileId = "default"; // null when creating a brand new profile
let snsDraftProvider = "openai";
let snsModelFilter = "";
let isSnsSidebarOpen = false;
let isSnsMemoryOpen = false;
let isSnsBusy = false;
let snsStreamState = null; // { rawContent, thinkingText, startedAt, cancelFn, timerId }
let isSnsTesting = false;
let isSnsFetchingModels = false;
let snsConfigStatusText = "";
let snsConfigStatusKind = ""; // "" | "ok" | "err"
let aiClient = null;

function getActiveAIProfile() {
  return snsAIStore.profiles.find((p) => p.id === snsAIStore.activeProfileId) || snsAIStore.profiles[0];
}

function getEditingAIProfile() {
  if (!snsEditingProfileId) return null;
  return snsAIStore.profiles.find((p) => p.id === snsEditingProfileId) || getActiveAIProfile();
}

function getActiveSnsThread() {
  const contact = getActiveContact();
  let th = snsThreadStore.threads.find((t) => t.id === snsThreadStore.activeThreadId);
  const thContact = th?.contactId || "futaba";
  if (!th || thContact !== contact.id) {
    th = snsThreadStore.threads.find((t) => (t.contactId || "futaba") === contact.id);
    if (!th) {
      th = createEmptyThread(getBeijingNow().dateKey);
      th.contactId = contact.id;
      th.t3ThreadId = null;
      snsThreadStore.threads.unshift(th);
    }
    snsThreadStore.activeThreadId = th.id;
  }
  return th;
}

function persistSnsThread(th) {
  if (!th) return;
  th.title = deriveThreadTitle(th.messages);
  th.updatedAt = Date.now();
  if (!th.dateKey) th.dateKey = getBeijingNow().dateKey;
  if (snsThreadStore.threads.some((t) => t.id === th.id)) {
    snsThreadStore.threads = [th, ...snsThreadStore.threads.filter((t) => t.id !== th.id)];
  }
  saveSnsThreads(snsThreadStore);
}

function persistActiveSnsThread() {
  persistSnsThread(getActiveSnsThread());
}

/* ==========================================================================
   BEIJING TIME (Asia/Shanghai) HELPERS
   ========================================================================== */
function getBeijingNow() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(now);

  const map = {};
  for (const p of parts) {
    if (p.type !== "literal") map[p.type] = p.value;
  }
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  let hour = Number(map.hour) % 24;
  let minute = Number(map.minute);

  if (mockHourOverride !== null && !Number.isNaN(mockHourOverride)) {
    hour = Math.max(0, Math.min(23, Math.floor(mockHourOverride)));
    minute = 30;
  }

  const dateKey = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { year, month, day, hour, minute, dateKey };
}

function parseDateKey(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  return { year: y, month: m, day: d, dow: new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay() };
}

function shiftDateKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function getSlotIndexByHour(hour) {
  const slots = scheduleData?.slots || [];
  for (let i = 0; i < slots.length; i++) {
    const start = Number(slots[i].startHour ?? 0);
    const end = Number(slots[i].endHour ?? 24);
    if (hour >= start && hour < end) return i;
  }
  return Math.max(0, slots.length - 1);
}

function parseMinutes(hhmm) {
  const [h, m] = String(hhmm || "00:00").split(":").map(Number);
  return h * 60 + (m || 0);
}

/* ==========================================================================
   STATE PERSISTENCE & MIGRATION
   ========================================================================== */
function loadState() {
  try {
    let raw = localStorage.getItem(STORAGE_KEY);
    let fromLegacy = false;
    if (!raw) {
      for (const k of LEGACY_KEYS) {
        const hit = localStorage.getItem(k);
        if (hit) {
          raw = hit;
          fromLegacy = true;
          break;
        }
      }
    }
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(DEFAULT_STATE),
      stats: { ...DEFAULT_STATE.stats, ...(parsed.stats || {}) },
      visits: { ...DEFAULT_STATE.visits, ...(parsed.visits || {}) },
      locations: Array.isArray(parsed.locations) ? parsed.locations : null,
      locationActivities: fromLegacy ? null : (parsed.locationActivities || null),
      quests: Array.isArray(parsed.quests) ? parsed.quests : null,
      palaces: Array.isArray(parsed.palaces) ? parsed.palaces : null,
      naviMemories: Array.isArray(parsed.naviMemories) ? parsed.naviMemories : [],
      days: fromLegacy ? {} : (parsed.days || {}),
      logs: Array.isArray(parsed.logs) ? parsed.logs : []
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

function saveState(options = {}) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
  pushNativeStateMirror();
  if (!options.fromSync) {
    localEditSeq += 1;
    syncMeta.dirty = true;
    persistSyncMeta();
    scheduleCloudSync(1200);
  }
}

function getLocations() {
  if (!Array.isArray(appState.locations)) {
    appState.locations = structuredClone(locationsData?.locations || []);
  }
  return appState.locations;
}

function pushNativeStateMirror() {
  if (!isNativeIOS() || !scheduleData || !locationsData || !questsData) return;
  const bjNow = getBeijingNow();
  const currentSlotId = scheduleData.slots[getSlotIndexByHour(bjNow.hour)]?.id || "evening";
  syncStateMirror({
    dateKey: bjNow.dateKey,
    currentSlotId,
    quests: getQuests().map((q) => ({
      id: q.id,
      title: q.title,
      subtasks: (q.subtasks || []).map((s) => ({
        id: s.id,
        label: s.label,
        current: s.current,
        target: s.target,
        unit: s.unit || ""
      }))
    })),
    locations: getLocations()
      .filter((l) => l.unlocked)
      .map((l) => ({ id: l.id, name: l.name }))
  });
}

function getEffectiveDayTemplate(dateKey) {
  if (isNativeIOS() && nativeCalendarStatus === "authorized" && nativeCalendarByDate[dateKey]) {
    return nativeCalendarByDate[dateKey];
  }
  const { dow } = parseDateKey(dateKey);
  return scheduleData.weeklyTemplate[String(dow)] || { dayType: "day_off" };
}

function bucketNativeCalendarEvents(events) {
  const bucketed = {};
  for (const s of scheduleData.slots) bucketed[s.id] = [];
  for (const ev of events || []) {
    if (ev.isAllDay) continue;
    const [hStr] = String(ev.startHHMM || "09:00").split(":");
    const startHour = Number(hStr);
    const slotIdx = Number.isNaN(startHour) ? 0 : getSlotIndexByHour(startHour);
    const slotId = scheduleData.slots[slotIdx]?.id || "morning";
    bucketed[slotId].push({
      title: ev.title || "日程",
      time: `${ev.startHHMM || "09:00"}-${ev.endHHMM || ev.startHHMM || "10:00"}`,
      location: ev.location || ev.calendarTitle || ""
    });
  }
  return bucketed;
}

function showToast(text, highlight = "") {
  const host = document.getElementById("toast");
  host.innerHTML = `<div class="p5-toast-inner">${escapeHtml(text)}${highlight ? `<strong>${escapeHtml(highlight)}</strong>` : ""}</div>`;
  host.classList.add("is-show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => host.classList.remove("is-show"), 2000);
}

function triggerStatNoteBurst(statId, points = 2, isLevelUp = false, newLv = null, isRainBonus = false) {
  const layer = document.getElementById("p5-note-layer");
  if (!layer) return;

  const statLabel = STAT_META.find((s) => s.id === statId)?.label || "属性";
  const count = isLevelUp ? 3 : Math.max(1, Math.min(3, Math.round(points || 1)));
  const offsets = count === 1
    ? [{ dx: "0px", rot: "-8deg", delay: "0ms" }]
    : count === 2
      ? [
          { dx: "-10px", rot: "-14deg", delay: "0ms" },
          { dx: "10px", rot: "8deg", delay: "90ms" }
        ]
      : [
          { dx: "-16px", rot: "-16deg", delay: "0ms" },
          { dx: "0px", rot: "-4deg", delay: "85ms" },
          { dx: "16px", rot: "12deg", delay: "170ms" }
        ];

  const burst = document.createElement("div");
  burst.className = "p5-stat-burst";
  const notesHtml = offsets
    .map(
      (o) =>
        `<span class="p5-note-glyph" style="--note-dx:${o.dx};--note-rot:${o.rot};--note-delay:${o.delay};">♪</span>`
    )
    .join("");
  const rainPrefix = isRainBonus && !isLevelUp ? "雨天红利 · " : "";
  const tagText = isLevelUp && newLv ? `${statLabel} RANK UP · LV.${newLv}` : `${rainPrefix}${statLabel} +${points}`;
  burst.innerHTML = `
    <div class="p5-notes-row">${notesHtml}</div>
    <div class="p5-note-tag${isLevelUp ? " is-levelup" : ""}">${escapeHtml(tagText)}</div>
  `;

  layer.innerHTML = "";
  layer.appendChild(burst);
  setTimeout(() => {
    if (burst.parentElement === layer) burst.remove();
  }, 1250);
}

/* ==========================================================================
   CHANGSHA REAL-TIME WEATHER (Open-Meteo, free & zero-key)
   ========================================================================== */
function classifyWmoCode(code) {
  const n = Number(code);
  if (Number.isNaN(n) || n <= 1) return { kind: "sun", label: "晴" };
  if (n <= 48) return { kind: "cloud", label: n >= 45 ? "雾" : "阴" };
  return { kind: "rain", label: n >= 71 && n <= 77 ? "雪" : "雨" };
}

function loadCachedWeather() {
  if (mockWeatherOverride) {
    const map = {
      rain: { kind: "rain", temp: 10, label: "雨" },
      cloud: { kind: "cloud", temp: 13, label: "阴" },
      sun: { kind: "sun", temp: 18, label: "晴" }
    };
    currentWeather = map[mockWeatherOverride] || currentWeather;
    return;
  }
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.kind) {
      currentWeather = { kind: parsed.kind, temp: parsed.temp ?? null, label: parsed.label || "晴" };
    }
  } catch {}
}

async function refreshChangshaWeather() {
  if (mockWeatherOverride) {
    loadCachedWeather();
    return;
  }
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.ts && Date.now() - parsed.ts < 30 * 60 * 1000) {
        currentWeather = { kind: parsed.kind, temp: parsed.temp ?? null, label: parsed.label || "晴" };
        return;
      }
    }
  } catch {}

  try {
    const url = "https://api.open-meteo.com/v1/forecast?latitude=28.155&longitude=112.936&current=weather_code,temperature_2m&timezone=Asia%2FShanghai";
    const res = await fetch(url);
    if (!res.ok) return;
    const data = await res.json();
    const cur = data?.current;
    if (!cur) return;
    const mapped = classifyWmoCode(cur.weather_code);
    const temp = typeof cur.temperature_2m === "number" ? Math.round(cur.temperature_2m) : null;
    currentWeather = { ...mapped, temp };
    localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify({ ...currentWeather, ts: Date.now() }));
    if (currentView === "today") renderToday();
  } catch {}
}

function getSlotReminders(dateKey, slotId, highlightSlotId) {
  if (!Array.isArray(nativeRemindersItems) || nativeRemindersItems.length === 0) return [];
  return nativeRemindersItems.filter((item) => {
    if (item.dueDateKey !== dateKey) return false;
    if (item.dueHHMM) {
      const [hStr] = String(item.dueHHMM).split(":");
      const h = Number(hStr);
      const idx = Number.isNaN(h) ? 0 : getSlotIndexByHour(h);
      return scheduleData.slots[idx]?.id === slotId;
    }
    return slotId === (highlightSlotId || "evening");
  });
}

function getInboxReminders() {
  if (!Array.isArray(nativeRemindersItems) || nativeRemindersItems.length === 0) return [];
  return nativeRemindersItems.filter((item) => !item.dueDateKey && !item.isCompleted);
}

function buildSlotNotificationSchedule() {
  return [
    { id: "lunch", title: "P5 Phone · 午饭时间", body: "上午收尾了，看看午饭和下午怎么安排。", hour: 12, minute: 0, repeats: true },
    { id: "afternoon", title: "P5 Phone · 下午行动", body: "进入下午自由时段，打开看看待办执行单。", hour: 16, minute: 0, repeats: true },
    { id: "evening", title: "P5 Phone · 晚间时段", body: "晚间时间到，推进主线还是放心娱乐，点开看一眼。", hour: 19, minute: 0, repeats: true }
  ];
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function getSlotItems(dateKey, slotId) {
  if (!appState.days[dateKey]) appState.days[dateKey] = {};
  if (!appState.days[dateKey][slotId] || !Array.isArray(appState.days[dateKey][slotId].items)) {
    appState.days[dateKey][slotId] = { items: [] };
  }
  return appState.days[dateKey][slotId].items;
}

function ensureLocationActivities() {
  if (!appState.locationActivities || typeof appState.locationActivities !== "object") {
    appState.locationActivities = {};
  }
  for (const loc of getLocations()) {
    if (!Array.isArray(appState.locationActivities[loc.id])) {
      appState.locationActivities[loc.id] = structuredClone(loc.activities || []);
    }
  }
  return appState.locationActivities;
}

function getLocationActivities(locId) {
  const map = ensureLocationActivities();
  if (!Array.isArray(map[locId])) map[locId] = [];
  return map[locId];
}

function getCourseTimingState(course, dateKey, bjNow) {
  if (dateKey < bjNow.dateKey) return "passed";
  if (dateKey > bjNow.dateKey) return "upcoming";

  const nowMin = bjNow.hour * 60 + bjNow.minute;
  const [startStr, endStr] = String(course.time || "").split("-");
  const startMin = parseMinutes(startStr);
  const endMin = parseMinutes(endStr || startStr);

  if (nowMin >= endMin) return "passed";
  if (nowMin >= startMin && nowMin < endMin) return "ongoing";
  return "upcoming";
}

function buildGoogleCalendarUrl({ title, dateKey, slotId, location }) {
  const slotTimes = {
    morning: ["090000", "113000"],
    lunch: ["120000", "133000"],
    afternoon: ["143000", "173000"],
    evening: ["190000", "210000"]
  };
  const [startT, endT] = slotTimes[slotId] || ["140000", "160000"];
  const ymd = dateKey.replace(/-/g, "");
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: title,
    dates: `${ymd}T${startT}/${ymd}T${endT}`,
    details: "由 P5 Phone 安排"
  });
  if (location) params.set("location", location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function buildBaiduMapUrl(query) {
  if (!query) return "";
  return `https://map.baidu.com/mobile/webapp/search/search/qt=s&wd=${encodeURIComponent(query)}/vt=map`;
}

/* ==========================================================================
   P5 TOP-LEFT PAPER-CUT HUD COLLAGE
   ========================================================================== */
function renderP5HudCollage(dateKey, slotId) {
  const host = document.getElementById("p5-hud-collage");
  const { month, day, dow } = parseDateKey(dateKey);
  const monthStr = String(month);
  const dayStr = String(day).padStart(2, "0");
  const weekdayWord = WEEKDAY_FULL[dow];
  const weekdayKanji = WEEKDAY_KANJI[dow];
  const slotWord = SLOT_EN_DISPLAY[slotId] || "Evening";
  const isTwoDigitMonth = monthStr.length > 1;
  const monthFontSize = isTwoDigitMonth ? 52 : 66;
  const monthX = isTwoDigitMonth ? 8 : 20;
  const dayX = isTwoDigitMonth ? 80 : 70;

  const wxCx = 226;
  const wxCy = 42;
  let weatherArt = "";
  if (currentWeather.kind === "rain") {
    // Iconic Persona 5 black umbrella + crimson handle + sharp rain slashes on tilted white patch
    weatherArt = `
      <path d="M206,44 Q226,20 246,44 Z" fill="#0B0B0F"/>
      <line x1="226" y1="26" x2="226" y2="57" stroke="#0B0B0F" stroke-width="3.2" stroke-linecap="square"/>
      <path d="M226,56 Q226,62 220,61" fill="none" stroke="#E60012" stroke-width="3.4" stroke-linecap="round"/>
      <line x1="210" y1="20" x2="205" y2="30" stroke="#E60012" stroke-width="2.6"/>
      <line x1="242" y1="18" x2="237" y2="28" stroke="#E60012" stroke-width="2.6"/>
      <line x1="246" y1="49" x2="242" y2="59" stroke="#0B0B0F" stroke-width="2.4"/>
    `;
  } else if (currentWeather.kind === "cloud") {
    // Sharp angular P5 paper-cut cloud silhouette
    weatherArt = `
      <polygon points="205,53 207,38 219,35 225,27 239,30 245,40 249,53" fill="#0B0B0F"/>
      <polygon points="212,48 242,48 240,51 210,51" fill="#E60012"/>
    `;
  } else {
    const rays = Array.from({ length: 8 }, (_, i) => {
      const a = (i * Math.PI) / 4;
      const x1 = wxCx + Math.cos(a) * 16;
      const y1 = wxCy + Math.sin(a) * 16;
      const x2 = wxCx + Math.cos(a - 0.17) * 11;
      const y2 = wxCy + Math.sin(a - 0.17) * 11;
      const x3 = wxCx + Math.cos(a + 0.17) * 11;
      const y3 = wxCy + Math.sin(a + 0.17) * 11;
      return `<polygon points="${x1.toFixed(1)},${y1.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)} ${x3.toFixed(1)},${y3.toFixed(1)}" fill="#0B0B0F"/>`;
    }).join("");
    weatherArt = `<circle cx="${wxCx}" cy="${wxCy}" r="10" fill="#0B0B0F"/>${rays}`;
  }

  const weatherBadgeText = currentWeather.temp !== null
    ? `长沙 ${currentWeather.temp}°${currentWeather.kind === "rain" ? " · 雨天+1♪" : ` ${currentWeather.label}`}`
    : (currentWeather.kind === "rain" ? "雨天 +1♪" : "");

  const dayBadgeWidth = Math.max(106, weekdayWord.length * 14 + 34);

  host.innerHTML = `
    <svg class="p5-hud-svg" viewBox="0 0 280 186" role="img" aria-label="${monthStr}月${dayStr}日 ${weekdayWord} ${slotWord}">
      <g transform="rotate(-10 226 42)">
        <polygon points="198,16 256,12 252,70 194,72" fill="#FFFFFF"/>
        ${weatherArt}
      </g>

      <g transform="rotate(-6 92 60)">
        <text x="${monthX}" y="68" font-family="Anton, Impact, sans-serif" font-size="${monthFontSize}" font-weight="900"
          fill="#FFFFFF" stroke="#FFFFFF" stroke-width="20" stroke-linejoin="round" paint-order="stroke fill">${monthStr}</text>
        <polygon points="${dayX - 18},84 ${dayX + 2},18 ${dayX + 14},22 ${dayX - 6},88"
          fill="#0B0B0F" stroke="#FFFFFF" stroke-width="10" stroke-linejoin="miter" paint-order="stroke fill"/>
        <text x="${dayX}" y="78" font-family="Anton, Impact, sans-serif" font-size="72" font-weight="900"
          fill="#FFFFFF" stroke="#FFFFFF" stroke-width="22" stroke-linejoin="round" paint-order="stroke fill">${dayStr}</text>

        <text x="${monthX}" y="68" font-family="Anton, Impact, sans-serif" font-size="${monthFontSize}" font-weight="900"
          fill="#0B0B0F" stroke="#0B0B0F" stroke-width="7" stroke-linejoin="round" paint-order="stroke fill">${monthStr}</text>
        <text x="${monthX}" y="68" font-family="Anton, Impact, sans-serif" font-size="${monthFontSize}" font-weight="900"
          fill="#0B0B0F" stroke="#FFFFFF" stroke-width="2.6" stroke-linejoin="round" paint-order="stroke fill">${monthStr}</text>

        <polygon points="${dayX - 15},82 ${dayX + 2},20 ${dayX + 10},23 ${dayX - 7},85" fill="#0B0B0F"/>

        <text x="${dayX}" y="78" font-family="Anton, Impact, sans-serif" font-size="72" font-weight="900"
          fill="#FFFFFF" stroke="#0B0B0F" stroke-width="11" stroke-linejoin="round" paint-order="stroke fill">${dayStr}</text>
      </g>

      <g transform="translate(74, 88) rotate(-8)">
        <polygon points="-8,2 ${dayBadgeWidth + 8},-4 ${dayBadgeWidth + 4},34 -10,38" fill="#FFFFFF"/>
        <polygon points="-4,5 ${dayBadgeWidth + 4},0 ${dayBadgeWidth},31 -6,34" fill="#0B0B0F"/>
        <text x="6" y="27" font-family="Anton, Impact, sans-serif" font-size="25" letter-spacing="0.5" fill="#E60012">${weekdayWord}</text>
        <rect x="${dayBadgeWidth - 26}" y="4" width="23" height="23" fill="#E60012"/>
        <text x="${dayBadgeWidth - 14.5}" y="22" text-anchor="middle" font-family="Noto Sans SC, sans-serif" font-size="16" font-weight="900" fill="#0B0B0F">${weekdayKanji}</text>
      </g>

      <g transform="translate(14, 128) rotate(-7)">
        <polygon points="0,4 142,-2 138,36 -2,40" fill="#FFFFFF"/>
        <text x="70" y="28" text-anchor="middle" font-family="Anton, Impact, sans-serif" font-size="26" letter-spacing="0.4" fill="#0B0B0F">${slotWord}</text>
      </g>
      ${weatherBadgeText ? `<text x="166" y="160" font-family="Noto Sans SC, sans-serif" font-size="12" font-weight="900" fill="${currentWeather.kind === "rain" ? "#FFE600" : "#A2A2AE"}">${escapeHtml(weatherBadgeText)}</text>` : ""}
    </svg>
  `;
}

/* ==========================================================================
   VIEW 1: TODAY HUD (BEIJING ROLLING WINDOW + MULTI-TASK PER SLOT)
   ========================================================================== */
function getHighlightSlotId(dateKey, dayTemplate, bjNow) {
  const slots = scheduleData.slots;
  const isToday = dateKey === bjNow.dateKey;
  const isPastDay = dateKey < bjNow.dateKey;
  if (isPastDay) return null;

  const startIdx = isToday ? getSlotIndexByHour(bjNow.hour) : 0;

  // Prefer the first slot from startIdx onwards that has NO classes (or all classes passed)
  for (let i = startIdx; i < slots.length; i++) {
    const s = slots[i];
    const courses = dayTemplate[s.id] || [];
    const hasActiveClass = courses.some((c) => getCourseTimingState(c, dateKey, bjNow) !== "passed");
    if (!hasActiveClass) return s.id;
  }

  // Fallback: stay on the current clock slot (NEVER jump backwards to morning!)
  return slots[startIdx]?.id || null;
}

function getDefaultTargetSlotId() {
  const bjNow = getBeijingNow();
  const dayTemplate = getEffectiveDayTemplate(viewingDateKey);
  return pendingSlotId || getHighlightSlotId(viewingDateKey, dayTemplate, bjNow) || scheduleData.slots[scheduleData.slots.length - 1].id;
}

function renderToday() {
  const bjNow = getBeijingNow();
  const dayTemplate = getEffectiveDayTemplate(viewingDateKey);
  const isToday = viewingDateKey === bjNow.dateKey;
  const isPastDay = viewingDateKey < bjNow.dateKey;

  const currentClockIdx = isToday ? getSlotIndexByHour(bjNow.hour) : 0;
  const hudSlotId = isToday ? scheduleData.slots[currentClockIdx].id : "morning";
  const highlightSlotId = getHighlightSlotId(viewingDateKey, dayTemplate, bjNow);

  renderP5HudCollage(viewingDateKey, hudSlotId);

  // Countdown (from editable Palace / Exam queue + 10-tick urgency ruler)
  const primaryPalace = getPrimaryPalace(viewingDateKey);
  const daysEl = document.getElementById("countdown-days");
  const unitEl = document.querySelector(".countdown-unit");
  const titleEl = document.getElementById("countdown-title");
  const rulerEl = document.getElementById("countdown-ruler");
  if (primaryPalace) {
    const diffDays = computeDaysDiff(viewingDateKey, primaryPalace.targetDate);
    if (diffDays > 0) {
      daysEl.textContent = String(diffDays);
      daysEl.classList.remove("is-done");
      if (unitEl) unitEl.textContent = "天";
    } else if (diffDays === 0) {
      daysEl.textContent = "今";
      daysEl.classList.add("is-done");
      if (unitEl) unitEl.textContent = "";
    } else {
      daysEl.textContent = "完";
      daysEl.classList.add("is-done");
      if (unitEl) unitEl.textContent = "";
    }
    titleEl.textContent = primaryPalace.title;
    if (rulerEl) {
      const remTicks = diffDays <= 0 ? 0 : Math.max(1, Math.min(10, Math.ceil((diffDays / 30) * 10)));
      const nowIdx = Math.max(0, Math.min(9, 10 - remTicks));
      rulerEl.innerHTML = Array.from({ length: 10 }, (_, i) => {
        const cls = i === nowIdx && diffDays > 0
          ? "countdown-tick is-now"
          : i >= 10 - remTicks
            ? "countdown-tick is-remaining"
            : "countdown-tick";
        return `<span class="${cls}"></span>`;
      }).join("");
      rulerEl.classList.remove("is-hidden");
    }
  } else {
    daysEl.textContent = "CLEAR";
    daysEl.classList.add("is-done");
    if (unitEl) unitEl.textContent = "";
    titleEl.textContent = "设下一目标";
    if (rulerEl) rulerEl.classList.add("is-hidden");
  }

  // Hand-brushed P5 mission banner (cloud MCP slow-main + fast-TTL-sub first, graceful local fallback)
  updateTodayMissionBanner(viewingDateKey, primaryPalace, highlightSlotId);

  const stream = document.getElementById("slots-stream");
  stream.innerHTML = "";

  // Split slots into past vs active/upcoming
  const pastSlots = [];
  const activeSlots = [];

  scheduleData.slots.forEach((slot, idx) => {
    if (isPastDay || (isToday && idx < currentClockIdx)) {
      pastSlots.push(slot);
    } else {
      activeSlots.push(slot);
    }
  });

  // Graphic 4-slot solid icon timeline bar (replaces verbose "已过 X 个时段" text)
  const tlBar = document.createElement("div");
  tlBar.className = "slot-timeline-bar";
  tlBar.setAttribute("aria-label", "今日时段进度");
  scheduleData.slots.forEach((slot, idx) => {
    const isPast = isPastDay || (isToday && idx < currentClockIdx);
    const isCur = slot.id === highlightSlotId;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `slot-tl-node${isPast ? " is-past" : isCur ? " is-current" : " is-upcoming"}${isPast && showPastSlots ? " is-expanded" : ""}`;
    btn.title = isPast ? `${slot.label}（点击展开/收起）` : slot.label;
    btn.setAttribute("aria-label", slot.label);
    btn.innerHTML = `${solidIconSvg(SLOT_ICON_PATHS[slot.id] || SLOT_ICON_PATHS.afternoon)}<span class="slot-tl-dot"></span>`;
    if (isPast) {
      btn.addEventListener("click", () => {
        haptic("selection");
        showPastSlots = !showPastSlots;
        renderToday();
      });
    }
    tlBar.appendChild(btn);
  });
  stream.appendChild(tlBar);

  if (pastSlots.length > 0 && showPastSlots) {
    const wrap = document.createElement("div");
    wrap.className = "past-slots-wrap";
    for (const slot of pastSlots) {
      wrap.appendChild(buildPastSlotRow(slot, dayTemplate));
    }
    stream.appendChild(wrap);
  }

  for (const slot of activeSlots) {
    const isHighlight = slot.id === highlightSlotId;
    stream.appendChild(buildActiveSlotRow(slot, dayTemplate, bjNow, isHighlight, highlightSlotId));
  }

  // Unscheduled Apple Reminders inbox drawer (frameless, zero boxes)
  const inboxItems = getInboxReminders();
  if (inboxItems.length > 0) {
    const inboxToggle = document.createElement("button");
    inboxToggle.type = "button";
    inboxToggle.className = "past-slots-toggle";
    inboxToggle.innerHTML = `<span>苹果提醒收件箱（${inboxItems.length} 条未排期）</span><span>${showRemindersInbox ? "收起" : "展开"}</span>`;
    inboxToggle.addEventListener("click", () => {
      haptic("selection");
      showRemindersInbox = !showRemindersInbox;
      renderToday();
    });
    stream.appendChild(inboxToggle);

    if (showRemindersInbox) {
      const ul = document.createElement("ul");
      ul.className = "inbox-reminders-list";
      for (const rem of inboxItems) {
        const li = document.createElement("li");
        li.className = "slot-task-item";
        li.innerHTML = `
          <button type="button" class="slot-task-toggle">
            <span class="slot-task-mark">○</span>
            <span class="slot-task-text">${escapeHtml(rem.title)}</span>
            ${rem.listTitle ? `<span class="slot-task-loc">${escapeHtml(rem.listTitle)}</span>` : ""}
          </button>
        `;
        li.querySelector(".slot-task-toggle").addEventListener("click", () => toggleNativeReminderItem(rem));
        ul.appendChild(li);
      }
      stream.appendChild(ul);
    }
  }
}

function toggleNativeReminderItem(rem) {
  const nextDone = !rem.isCompleted;
  rem.isCompleted = nextDone;
  setNativeReminderCompleted(rem.id, nextDone);
  if (nextDone) {
    const rainBonus = currentWeather.kind === "rain" ? 1 : 0;
    const pts = 2 + rainBonus;
    const beforeLv = xpToLevelInfo(appState.stats.life || 0).lv;
    appState.stats.life = (appState.stats.life || 0) + pts;
    const afterLv = xpToLevelInfo(appState.stats.life).lv;
    saveState();
    haptic("success");
    triggerStatNoteBurst("life", pts, afterLv > beforeLv, afterLv, rainBonus > 0);
    showToast("已完成并同步提醒事项", rem.title);
  } else {
    haptic("light");
  }
  renderToday();
}

function buildPastSlotRow(slot, dayTemplate) {
  const courses = dayTemplate[slot.id] || [];
  const items = getSlotItems(viewingDateKey, slot.id);
  const summaryParts = [
    ...courses.map((c) => c.title),
    ...items.map((it) => (it.locationName ? `${it.locationName}·${it.text}` : it.text))
  ];
  const row = document.createElement("article");
  row.className = "slot-row is-done";
  row.innerHTML = `
    <div class="slot-main-line">
      <span class="slot-name">${escapeHtml(slot.label)}</span>
      <span class="slot-content">${escapeHtml(summaryParts.length ? summaryParts.join(" / ") : "已过")}</span>
    </div>
  `;
  return row;
}

function buildActiveSlotRow(slot, dayTemplate, bjNow, isHighlight, highlightSlotId = null) {
  const courses = dayTemplate[slot.id] || [];
  const items = getSlotItems(viewingDateKey, slot.id);
  const reminders = getSlotReminders(viewingDateKey, slot.id, highlightSlotId);
  const hasCourses = courses.length > 0;
  const hasAnyItems = items.length > 0 || reminders.length > 0;
  const isAddingHere = inlineAddingSlotId === slot.id;

  const row = document.createElement("article");
  row.className = `slot-row ${isHighlight ? "is-current" : hasCourses ? "is-study" : "is-upcoming"}`;

  // Calendar export helper (uses first task or slot label)
  const firstTask = items[0];
  const calTitle = firstTask ? (firstTask.locationName ? `${firstTask.locationName} - ${firstTask.text}` : firstTask.text) : `${slot.label}安排`;
  const calLocation = firstTask?.locationName || "";
  const calUrl = buildGoogleCalendarUrl({
    title: calTitle,
    dateKey: viewingDateKey,
    slotId: slot.id,
    location: calLocation
  });

  let calActionHtml = "";
  if (isHighlight && items.length > 0) {
    if (isNativeIOS() && nativeCalendarStatus === "authorized") {
      calActionHtml = `<button type="button" class="slot-inline-link" data-native-cal-add="1">写入日历</button>`;
    } else if (!isNativeIOS()) {
      calActionHtml = `<a class="slot-inline-link" href="${calUrl}" target="_blank" rel="noopener noreferrer">同步日历 ↗</a>`;
    }
  }

  // Top label row
  const topHtml = `
    <div class="slot-top">
      <span class="slot-name">${escapeHtml(slot.label)}</span>
      ${calActionHtml}
    </div>
  `;

  // Fixed class rows (automatic, never require manual entry or check-in)
  let coursesHtml = "";
  if (hasCourses) {
    coursesHtml = `<ul class="course-list">${courses.map((c) => {
      const st = getCourseTimingState(c, viewingDateKey, bjNow);
      const startOnly = String(c.time || "").split("-")[0];
      return `
        <li class="course-item is-${st}">
          <span class="course-time">${escapeHtml(startOnly)}</span>
          <span class="course-title">${escapeHtml(c.title)}</span>
          <span class="course-room">${escapeHtml(c.location || "")}</span>
        </li>
      `;
    }).join("")}</ul>`;
  }

  // Scheduled Apple Reminders + Custom multi-task items list
  let itemsHtml = "";
  if (hasAnyItems) {
    const remRowsHtml = reminders.map((rem) => `
      <li class="slot-task-item is-reminder${rem.isCompleted ? " is-done" : ""}" data-rem-id="${escapeHtml(rem.id)}">
        <button type="button" class="slot-task-toggle" data-toggle-rem="${escapeHtml(rem.id)}">
          <span class="slot-task-mark">${rem.isCompleted ? "✓" : "○"}</span>
          <span class="slot-task-text">${escapeHtml(rem.title)}</span>
          <span class="slot-task-loc">${escapeHtml(rem.dueHHMM || rem.listTitle || "提醒")}</span>
        </button>
      </li>
    `).join("");
    const customRowsHtml = items.map((it) => `
      <li class="slot-task-item${it.done ? " is-done" : ""}" data-item-id="${escapeHtml(it.id)}">
        <button type="button" class="slot-task-toggle" data-toggle-id="${escapeHtml(it.id)}">
          <span class="slot-task-mark">${it.done ? "✓" : "○"}</span>
          <span class="slot-task-text">${escapeHtml(it.text)}</span>
          ${it.locationName ? `<span class="slot-task-loc">${escapeHtml(it.locationName)}</span>` : ""}
        </button>
        <button type="button" class="slot-task-del" data-del-id="${escapeHtml(it.id)}" aria-label="删除此项">×</button>
      </li>
    `).join("");
    itemsHtml = `<ul class="slot-tasks">${remRowsHtml}${customRowsHtml}</ul>`;
  } else if (!hasCourses) {
    const emptyTitle = isHighlight ? (slot.id === "lunch" ? "午饭去哪吃？" : "自由行动") : (slot.id === "lunch" ? "午饭时段" : "自由时段");
    itemsHtml = `<div class="slot-content">${escapeHtml(emptyTitle)}</div>`;
  }

  // Inline quick-add form if open on this slot
  const inlineFormHtml = isAddingHere ? `
    <form class="slot-inline-add-form" data-inline-form="${slot.id}">
      <input class="slot-inline-input" type="text" placeholder="输入一项安排，回车添加" required />
      <button type="submit" class="slot-inline-submit">添加</button>
      <button type="button" class="slot-inline-link" data-cancel-inline="1">取消</button>
    </form>
  ` : "";

  // Footer controls for this slot
  let actionsHtml = "";
  if (isHighlight) {
    actionsHtml = `
      <div class="slot-actions">
        <button type="button" class="slot-primary-trigger" data-open-map="${slot.id}">去地图选点 →</button>
        <button type="button" class="slot-inline-link" data-start-inline="${slot.id}">+ 加一项</button>
      </div>
    `;
  } else {
    actionsHtml = `
      <div class="slot-row-tools">
        <button type="button" class="slot-inline-link" data-open-map="${slot.id}">地图选点 →</button>
        <button type="button" class="slot-inline-link" data-start-inline="${slot.id}">+ 加一项</button>
      </div>
    `;
  }

  row.innerHTML = topHtml + coursesHtml + itemsHtml + inlineFormHtml + actionsHtml;

  // Bind native iOS Calendar buttons (shown only inside native iOS shell)
  row.querySelector("[data-native-cal-connect]")?.addEventListener("click", () => {
    haptic("light");
    requestCalendarAndFetch(viewingDateKey);
  });
  row.querySelector("[data-native-cal-add]")?.addEventListener("click", () => {
    haptic("medium");
    createNativeCalendarEvent({
      title: calTitle,
      dateKey: viewingDateKey,
      slotId: slot.id,
      location: calLocation
    });
  });

  // Bind task & native reminder toggle/delete
  row.querySelectorAll("[data-toggle-rem]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const rem = reminders.find((r) => r.id === btn.dataset.toggleRem);
      if (rem) toggleNativeReminderItem(rem);
    });
  });
  row.querySelectorAll("[data-toggle-id]").forEach((btn) => {
    btn.addEventListener("click", () => toggleSlotItem(slot.id, btn.dataset.toggleId));
  });
  row.querySelectorAll("[data-del-id]").forEach((btn) => {
    btn.addEventListener("click", () => removeSlotItem(slot.id, btn.dataset.delId));
  });

  // Bind map jump
  const mapBtn = row.querySelector("[data-open-map]");
  if (mapBtn) {
    mapBtn.addEventListener("click", () => {
      pendingSlotId = slot.id;
      switchView("map");
    });
  }

  // Bind inline quick-add
  const addBtn = row.querySelector("[data-start-inline]");
  if (addBtn) {
    addBtn.addEventListener("click", () => {
      inlineAddingSlotId = inlineAddingSlotId === slot.id ? null : slot.id;
      renderToday();
      const input = document.querySelector(`[data-inline-form="${slot.id}"] input`);
      if (input) input.focus();
    });
  }

  const form = row.querySelector("[data-inline-form]");
  if (form) {
    form.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const val = form.querySelector("input").value.trim();
      if (!val) return;
      addSlotItem(slot.id, { text: val });
      inlineAddingSlotId = null;
      renderToday();
    });
    form.querySelector("[data-cancel-inline]")?.addEventListener("click", () => {
      inlineAddingSlotId = null;
      renderToday();
    });
  }

  if (isHighlight) {
    const wmSticker = slot.id === "lunch" ? "canteen" : slot.id === "evening" ? "cafe-nightdesk" : "street";
    const wmImg = document.createElement("img");
    wmImg.className = "slot-ribbon-watermark";
    wmImg.src = `./assets/landmarks/${wmSticker}.png`;
    wmImg.alt = "";
    wmImg.setAttribute("aria-hidden", "true");
    row.prepend(wmImg);
  }

  return row;
}

function addSlotItem(slotId, payload) {
  const items = getSlotItems(viewingDateKey, slotId);
  items.push({
    id: `it-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    text: payload.text,
    locationId: payload.locationId || "",
    locationName: payload.locationName || "",
    stat: payload.stat || "",
    points: payload.stat ? (payload.points || 2) : 0,
    done: false,
    xpGranted: false
  });
  if (payload.locationId) {
    appState.visits[payload.locationId] = (appState.visits[payload.locationId] || 0) + 1;
  }
  saveState();
}

function toggleSlotItem(slotId, itemId) {
  const items = getSlotItems(viewingDateKey, slotId);
  const item = items.find((i) => i.id === itemId);
  if (!item) return;

  item.done = !item.done;

  // Grant optional stat XP once when checked off (+1 rainy day bonus in Changsha!)
  if (item.done && item.stat && !item.xpGranted) {
    item.xpGranted = true;
    const rainBonus = currentWeather.kind === "rain" ? 1 : 0;
    const pts = (item.points || 2) + rainBonus;
    const beforeLv = xpToLevelInfo(appState.stats[item.stat] || 0).lv;
    appState.stats[item.stat] = (appState.stats[item.stat] || 0) + pts;
    const afterLv = xpToLevelInfo(appState.stats[item.stat]).lv;

    const bjNow = getBeijingNow();
    appState.logs.unshift({
      date: bjNow.dateKey,
      slotId,
      locationName: item.locationName || scheduleData.slots.find((s) => s.id === slotId)?.label || "今日",
      activityName: item.text,
      stat: item.stat,
      points: pts
    });
    appState.logs = appState.logs.slice(0, 40);

    const statLabel = STAT_META.find((s) => s.id === item.stat)?.label || "属性";
    triggerStatNoteBurst(item.stat, pts, afterLv > beforeLv, afterLv, rainBonus > 0);
    if (afterLv > beforeLv) {
      haptic("success");
      showToast(`${statLabel} 升级`, `Lv.${afterLv}`);
    } else {
      haptic("success");
      showToast(rainBonus ? "雨天红利" : "已完成", `${statLabel} +${pts}`);
    }
  } else if (item.done) {
    haptic("success");
    showToast("已完成", item.text);
  } else {
    haptic("light");
  }

  saveState();
  renderToday();
}

function removeSlotItem(slotId, itemId) {
  const items = getSlotItems(viewingDateKey, slotId);
  const idx = items.findIndex((i) => i.id === itemId);
  if (idx !== -1) {
    items.splice(idx, 1);
    saveState();
    renderToday();
  }
}

/* ==========================================================================
   VIEW 2: FULL-BLEED MAP, 68-STICKER UNLOCK FLOW & METRO EXTENSION
   ========================================================================== */
function renderStickerCatalogPicker({ catsHostId, gridHostId, activeCat, selectedStickerId, onCatChange, onPickSticker }) {
  const catsHost = document.getElementById(catsHostId);
  const gridHost = document.getElementById(gridHostId);
  if (!catsHost || !gridHost || !landmarksCatalog) return;

  const categories = landmarksCatalog.categories || [];
  const items = landmarksCatalog.items || [];
  const currentCat = categories.some((c) => c.id === activeCat) ? activeCat : (categories[0]?.id || "food");

  catsHost.innerHTML = "";
  for (const cat of categories) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.cat = cat.id;
    btn.className = `sticker-cat-btn${cat.id === currentCat ? " is-active" : ""}`;
    btn.textContent = cat.name;
    btn.addEventListener("click", () => {
      haptic("selection");
      onCatChange(cat.id);
    });
    catsHost.appendChild(btn);
  }

  gridHost.innerHTML = "";
  const visible = items.filter((it) => it.category === currentCat);
  for (const it of visible) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.sticker = it.id;
    btn.className = `sticker-cell${it.id === selectedStickerId ? " is-picked" : ""}`;
    btn.innerHTML = `
      <img src="./assets/landmarks/${escapeHtml(it.id)}.png" alt="${escapeHtml(it.name)}" decoding="async" />
      <span>${escapeHtml(it.name)}</span>
    `;
    btn.addEventListener("click", () => {
      haptic("selection");
      onPickSticker(it.id);
    });
    gridHost.appendChild(btn);
  }
}

function renderMap() {
  const locs = getLocations();
  const campusRegion = locationsData.regions.find((r) => r.id === "campus");
  const aroundRegion = locationsData.regions.find((r) => r.id === "around");
  const campusUnlocked = locs.filter((l) => l.regionId === "campus" && l.unlocked).length;
  const aroundUnlocked = locs.filter((l) => l.regionId === "around" && l.unlocked).length;

  const campusPct = campusRegion ? Math.min(100, Math.round((campusUnlocked / campusRegion.targetCount) * 100)) : 0;
  const aroundPct = aroundRegion ? Math.min(100, Math.round((aroundUnlocked / aroundRegion.targetCount) * 100)) : 0;

  document.getElementById("explore-campus-pct").textContent = `${campusPct}%`;
  document.getElementById("explore-around-pct").textContent = `${aroundPct}%`;

  document.getElementById("map-place-banner")?.classList.toggle("is-hidden", !isUnlockingLocation);
  document.querySelector(".map-hud-right")?.classList.toggle("is-hidden", isUnlockingLocation);
  document.querySelector(".map-hud-top")?.classList.toggle("is-hidden", isUnlockingLocation);

  const wrap = document.getElementById("map-canvas-wrap");
  renderMapSvg(wrap, {
    locations: locs,
    selectedId: selectedLocationId,
    justUnlockedId: justUnlockedLocationId,
    placingCoords: isUnlockingLocation ? unlockCoords : null,
    catalogSizes: landmarkSizesMap,
    onSelect: (id) => {
      haptic("light");
      selectedLocationId = id;
      isAddingLocationOpt = false;
      isManagingLocationOpts = false;
      isPickingSheetIcon = false;
      deleteLocationArmed = false;
      const acts = getLocationActivities(id);
      selectedActivityId = acts[0]?.id || null;
      renderMap();
    },
    onClear: () => {
      if (!selectedLocationId) return;
      selectedLocationId = null;
      selectedActivityId = null;
      isAddingLocationOpt = false;
      isManagingLocationOpts = false;
      isPickingSheetIcon = false;
      deleteLocationArmed = false;
      renderMap();
    },
    onPickCoords: (coords) => {
      unlockCoords = coords;
      haptic("light");
      renderMap();
    }
  });

  renderLocationSheet();
  renderUnlockSheet();
}

function renderUnlockSheet() {
  const sheet = document.getElementById("unlock-sheet");
  if (!sheet) return;
  if (!isUnlockingLocation) {
    sheet.classList.remove("is-open");
    sheet.setAttribute("aria-hidden", "true");
    return;
  }

  sheet.querySelectorAll(".unlock-region-btn").forEach((btn) => {
    btn.classList.toggle("is-picked", btn.dataset.region === unlockRegion);
  });

  renderStickerCatalogPicker({
    catsHostId: "unlock-icon-cats",
    gridHostId: "unlock-icon-grid",
    activeCat: unlockIconCategory,
    selectedStickerId: unlockSelectedSticker,
    onCatChange: (catId) => {
      unlockIconCategory = catId;
      renderUnlockSheet();
    },
    onPickSticker: (stickerId) => {
      unlockSelectedSticker = stickerId;
      renderUnlockSheet();
    }
  });

  sheet.classList.add("is-open");
  sheet.setAttribute("aria-hidden", "false");
}

function startUnlockLocationMode() {
  selectedLocationId = null;
  selectedActivityId = null;
  isAddingLocationOpt = false;
  isManagingLocationOpts = false;
  isPickingSheetIcon = false;
  deleteLocationArmed = false;
  isUnlockingLocation = true;
  unlockCoords = getMapViewportCenterWorld(document.getElementById("map-canvas-wrap"));
  unlockRegion = "campus";
  unlockIconCategory = landmarksCatalog?.categories?.[0]?.id || "food";
  const firstInCat = landmarksCatalog?.items?.find((i) => i.category === unlockIconCategory);
  unlockSelectedSticker = firstInCat?.id || "food-burger";
  const nameInput = document.getElementById("input-unlock-name");
  if (nameInput) nameInput.value = "";
  haptic("medium");
  renderMap();
}

function cancelUnlockLocationMode() {
  isUnlockingLocation = false;
  unlockCoords = null;
  renderMap();
}

function confirmUnlockLocation(ev) {
  ev.preventDefault();
  const input = document.getElementById("input-unlock-name");
  const name = String(input?.value || "").trim();
  if (!name) return;

  const locs = getLocations();
  const coords = unlockCoords || getMapViewportCenterWorld(document.getElementById("map-canvas-wrap"));

  // Find nearest existing unlocked station for 0°/45°/90° metro branch extension
  let parentId = "";
  let bestDist = Infinity;
  for (const existing of locs) {
    if (!existing.unlocked) continue;
    const d = Math.hypot(existing.coords.x - coords.x, existing.coords.y - coords.y);
    if (d < bestDist) {
      bestDist = d;
      parentId = existing.id;
    }
  }

  const newLoc = {
    id: `loc-${Date.now().toString(36)}`,
    name,
    regionId: unlockRegion === "around" ? "around" : "campus",
    unlocked: true,
    coords: { x: coords.x, y: coords.y },
    labelSide: coords.x > 460 ? "left" : "right",
    landmark: unlockSelectedSticker || "explore-star",
    parentId,
    activities: [],
    navQuery: `长沙 ${name}`
  };

  locs.push(newLoc);
  ensureLocationActivities()[newLoc.id] = [];

  // Reward +2 探索 XP for unlocking a new station!
  const beforeLv = xpToLevelInfo(appState.stats.explore || 0).lv;
  appState.stats.explore = (appState.stats.explore || 0) + 2;
  const afterLv = xpToLevelInfo(appState.stats.explore).lv;
  appState.logs.unshift({
    date: getBeijingNow().dateKey,
    slotId: "map",
    locationName: name,
    activityName: "解锁新据点",
    stat: "explore",
    points: 2
  });
  appState.logs = appState.logs.slice(0, 40);

  isUnlockingLocation = false;
  unlockCoords = null;
  justUnlockedLocationId = newLoc.id;
  selectedLocationId = null;
  saveState();

  haptic("heavy");
  showToast("新据点解锁", name);
  renderMap();

  clearTimeout(justUnlockedTimer);
  justUnlockedTimer = setTimeout(() => {
    justUnlockedLocationId = null;
    selectedLocationId = newLoc.id;
    triggerStatNoteBurst("explore", 2, afterLv > beforeLv, afterLv, false);
    if (currentView === "map") renderMap();
  }, 1150);
}

function deleteSelectedLocation() {
  const locs = getLocations();
  const idx = locs.findIndex((l) => l.id === selectedLocationId);
  if (idx === -1) return;

  if (!deleteLocationArmed) {
    deleteLocationArmed = true;
    haptic("warning");
    renderLocationSheet();
    return;
  }

  const removed = locs[idx];
  locs.splice(idx, 1);
  if (appState.locationActivities) {
    delete appState.locationActivities[removed.id];
  }
  selectedLocationId = null;
  selectedActivityId = null;
  isAddingLocationOpt = false;
  isManagingLocationOpts = false;
  isPickingSheetIcon = false;
  deleteLocationArmed = false;
  saveState();
  haptic("medium");
  renderMap();
  showToast("已删除地点", removed.name);
}

function renderOptStatChips() {
  const host = document.getElementById("sheet-opt-stats");
  host.innerHTML = "";
  const choices = [{ id: "", label: "不挂维度" }, ...STAT_META];
  for (const ch of choices) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `opt-stat-chip${ch.id === newOptStat ? " is-picked" : ""}`;
    btn.textContent = ch.label;
    btn.addEventListener("click", () => {
      newOptStat = ch.id;
      renderOptStatChips();
    });
    host.appendChild(btn);
  }
}

function renderLocationSheet() {
  const sheet = document.getElementById("location-sheet");
  const loc = isUnlockingLocation ? null : getLocations().find((l) => l.id === selectedLocationId);

  if (!loc) {
    sheet.classList.remove("is-open");
    sheet.setAttribute("aria-hidden", "true");
    return;
  }

  const regionName = locationsData.regions.find((r) => r.id === loc.regionId)?.name || "";
  const visitCount = appState.visits[loc.id] || 0;
  const acts = getLocationActivities(loc.id);

  document.getElementById("sheet-title").textContent = loc.name;
  document.getElementById("sheet-meta").textContent = `${regionName} · 到访 ${visitCount} 次`;

  const iconBtn = document.getElementById("btn-sheet-icon");
  if (iconBtn) iconBtn.classList.toggle("is-active", isPickingSheetIcon);

  const iconPickerWrap = document.getElementById("sheet-icon-picker");
  if (iconPickerWrap) {
    iconPickerWrap.classList.toggle("is-hidden", !isPickingSheetIcon);
    if (isPickingSheetIcon) {
      renderStickerCatalogPicker({
        catsHostId: "sheet-icon-cats",
        gridHostId: "sheet-icon-grid",
        activeCat: sheetIconCategory,
        selectedStickerId: loc.landmark,
        onCatChange: (catId) => {
          sheetIconCategory = catId;
          renderLocationSheet();
        },
        onPickSticker: (stickerId) => {
          loc.landmark = stickerId;
          saveState();
          haptic("medium");
          renderMap();
          showToast("已更换图标", loc.name);
        }
      });
    }
  }

  const manageBtn = document.getElementById("btn-sheet-manage");
  manageBtn.classList.toggle("is-hidden", acts.length === 0);
  manageBtn.textContent = isManagingLocationOpts ? "完成" : "管理";
  manageBtn.classList.toggle("is-active", isManagingLocationOpts);

  // Inline add-option form
  const addForm = document.getElementById("sheet-add-form");
  addForm.classList.toggle("is-hidden", !isAddingLocationOpt);
  if (isAddingLocationOpt) {
    renderOptStatChips();
  }

  // Ensure valid selection
  if (acts.length > 0 && !acts.some((a) => a.id === selectedActivityId)) {
    selectedActivityId = acts[0].id;
  } else if (acts.length === 0) {
    selectedActivityId = null;
  }

  const list = document.getElementById("sheet-activities");
  list.innerHTML = "";

  if (acts.length === 0) {
    list.innerHTML = `<li class="sheet-empty">还没有选项，点右上角「+ 加选项」写下你在这里的选择。</li>`;
  } else {
    for (const act of acts) {
      const statLabel = act.stat ? (STAT_META.find((s) => s.id === act.stat)?.label || "") : "";
      const li = document.createElement("li");
      li.className = "sheet-act-row";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `sheet-act-btn${act.id === selectedActivityId ? " is-picked" : ""}`;
      btn.innerHTML = `
        <span class="sheet-act-name">${escapeHtml(act.name)}</span>
        ${statLabel ? `<span class="sheet-act-stat">${escapeHtml(statLabel)} +${act.points || 2}</span>` : ""}
      `;
      btn.addEventListener("click", () => {
        selectedActivityId = act.id;
        renderLocationSheet();
      });
      li.appendChild(btn);

      if (isManagingLocationOpts) {
        const del = document.createElement("button");
        del.type = "button";
        del.className = "sheet-act-del";
        del.textContent = "×";
        del.setAttribute("aria-label", `删除 ${act.name}`);
        del.addEventListener("click", () => {
          const idx = acts.findIndex((a) => a.id === act.id);
          if (idx !== -1) {
            acts.splice(idx, 1);
            saveState();
            renderLocationSheet();
          }
        });
        li.appendChild(del);
      }

      list.appendChild(li);
    }
  }

  // Dynamic CTA showing exact target slot (e.g. 加入「午饭」)
  const targetSlotId = getDefaultTargetSlotId();
  const targetSlotLabel = scheduleData.slots.find((s) => s.id === targetSlotId)?.label || "此时段";
  const goBtn = document.getElementById("btn-go-action");
  goBtn.textContent = acts.length > 0 ? `加入「${targetSlotLabel}」` : "先添加选项";
  goBtn.disabled = acts.length === 0;

  const delLocBtn = document.getElementById("btn-sheet-delete-loc");
  if (delLocBtn) {
    delLocBtn.textContent = deleteLocationArmed ? "确认删除？" : "删除";
    delLocBtn.classList.toggle("is-confirming", deleteLocationArmed);
  }

  const navLink = document.getElementById("btn-baidu-nav");
  if (loc.navQuery) {
    navLink.href = buildBaiduMapUrl(loc.navQuery);
    navLink.classList.remove("is-hidden");
  } else {
    navLink.classList.add("is-hidden");
  }

  sheet.classList.add("is-open");
  sheet.setAttribute("aria-hidden", "false");
}

function commitLocationAction() {
  const loc = getLocations().find((l) => l.id === selectedLocationId);
  if (!loc) return;
  const acts = getLocationActivities(loc.id);
  const act = acts.find((a) => a.id === selectedActivityId) || acts[0];
  if (!act) return;

  const targetSlotId = getDefaultTargetSlotId();
  const targetSlotLabel = scheduleData.slots.find((s) => s.id === targetSlotId)?.label || "";

  addSlotItem(targetSlotId, {
    text: act.name,
    locationId: loc.id,
    locationName: loc.name,
    stat: act.stat || "",
    points: act.stat ? (act.points || 2) : 0
  });

  pendingSlotId = null;
  selectedLocationId = null;
  selectedActivityId = null;
  isAddingLocationOpt = false;
  isManagingLocationOpts = false;
  haptic("medium");
  switchView("today");
  showToast(`已加入「${targetSlotLabel}」`, `${loc.name} · ${act.name}`);
}

/* ==========================================================================
   VIEW 3: STATUS, PERMANENT LEVELS & LONG-TERM QUESTS
   ========================================================================== */
function xpToLevelInfo(totalXp) {
  let lv = 1;
  let remaining = Math.max(0, Math.floor(totalXp || 0));
  let need = 10;
  while (remaining >= need) {
    remaining -= need;
    lv += 1;
    need = 10 + (lv - 1) * 5;
  }
  return { lv, into: remaining, need };
}

function getRecent14DayStats() {
  const bjNow = getBeijingNow();
  const cutoffKey = shiftDateKey(bjNow.dateKey, -14);

  const recent = {};
  for (const s of STAT_META) recent[s.id] = 0;

  let hasAnyLog = false;
  for (const item of appState.logs) {
    if (item.date >= cutoffKey && item.stat && recent[item.stat] !== undefined) {
      recent[item.stat] += Number(item.points || 1);
      hasAnyLog = true;
    }
  }

  if (!hasAnyLog) {
    for (const s of STAT_META) recent[s.id] = appState.stats[s.id] || 0;
  }
  return recent;
}

function getQuests() {
  if (!Array.isArray(appState.quests)) {
    appState.quests = structuredClone(questsData?.quests || []);
  }
  for (const q of appState.quests) {
    if (!q.kind) {
      q.kind = (q.id === "campus-run" || q.stat === "fitness" || q.stat === "life") ? "goal" : "course";
    }
    if (typeof q.subtitle !== "string") q.subtitle = "";
  }
  return appState.quests;
}

function getNaviMemories() {
  if (!Array.isArray(appState.naviMemories)) {
    appState.naviMemories = [];
  }
  return appState.naviMemories;
}

function summarizeQuestUnits(quest) {
  const subs = quest.subtasks || [];
  let done = 0;
  let total = 0;
  for (const s of subs) {
    const t = Math.max(1, Number(s.target) || 1);
    const c = Math.max(0, Math.min(t, Number(s.current) || 0));
    done += c;
    total += t;
  }
  return { done, total };
}

function computeQuestPct(quest) {
  const subs = quest.subtasks || [];
  if (subs.length === 0) return 0;
  const avg = subs.reduce((sum, s) => {
    const t = Math.max(1, Number(s.target) || 1);
    const c = Math.max(0, Number(s.current) || 0);
    return sum + Math.min(1, c / t);
  }, 0) / subs.length;
  return Math.round(avg * 100);
}

function renderStatus() {
  const levelInfos = STAT_META.map((s) => ({
    ...s,
    xp: appState.stats[s.id] || 0,
    ...xpToLevelInfo(appState.stats[s.id] || 0)
  }));
  const totalLv = levelInfos.reduce((sum, item) => sum + item.lv, 0);
  document.getElementById("status-total-level").textContent = `LV.${totalLv}`;

  const recentMap = getRecent14DayStats();
  const recentValues = STAT_META.map((s) => recentMap[s.id] || 0);
  renderRadarSvg(recentValues);

  const grid = document.getElementById("stat-levels-grid");
  grid.innerHTML = "";
  for (const item of levelInfos) {
    const filled = Math.max(0, Math.min(10, Math.round((item.into / Math.max(1, item.need)) * 10)));
    const isMax = filled >= 10;
    const segsHtml = Array.from({ length: 10 }, (_, idx) => {
      const cls = idx < filled ? (isMax ? "stat-seg is-max" : "stat-seg is-filled") : "stat-seg";
      return `<span class="${cls}"></span>`;
    }).join("");
    const div = document.createElement("div");
    div.className = "stat-level-item";
    div.innerHTML = `
      <span class="stat-level-head">
        ${solidIconSvg(STAT_ICON_PATHS[item.id] || STAT_ICON_PATHS.study, "stat-icon-svg")}
        <span class="stat-level-name">${escapeHtml(item.label)}</span>
      </span>
      <span class="stat-seg-track" aria-label="${escapeHtml(item.label)} ${item.into}/${item.need}">${segsHtml}</span>
      <span class="stat-level-lv">LV.${item.lv}</span>
    `;
    grid.appendChild(div);
  }

  const allQuests = getQuests();
  const activeAll = allQuests.filter((q) => q.status !== "archived");
  const archivedAll = allQuests.filter((q) => q.status === "archived");

  const archBtn = document.getElementById("btn-toggle-archived");
  if (archivedAll.length === 0 && !showArchivedQuests) {
    archBtn.classList.add("is-hidden");
  } else {
    archBtn.classList.remove("is-hidden");
    archBtn.textContent = showArchivedQuests ? `进行中 (${activeAll.length})` : `已归档 ${archivedAll.length}`;
    archBtn.classList.toggle("is-active", showArchivedQuests);
  }

  const visiblePool = showArchivedQuests ? archivedAll : activeAll;
  const visibleCourses = visiblePool.filter((q) => q.kind === "course");
  const visibleGoals = visiblePool.filter((q) => q.kind !== "course");

  // 1. Gradescope-inspired 2-column P5 Courses Grid
  const coursesGrid = document.getElementById("courses-grid");
  if (coursesGrid) {
    coursesGrid.innerHTML = "";
    for (const c of visibleCourses) {
      const pct = computeQuestPct(c);
      const isArchived = c.status === "archived";
      const { done, total } = summarizeQuestUnits(c);
      const subText = c.subtitle || `${(c.subtasks || []).length} 项细分`;
      const tile = document.createElement("button");
      tile.type = "button";
      tile.className = `course-tile${isArchived ? " is-archived" : ""}`;
      tile.innerHTML = `
        <div class="course-tile-body">
          <div class="course-tile-top">
            <span class="course-tile-title">${escapeHtml(c.title)}</span>
            <span class="course-tile-pct">${pct}%</span>
          </div>
          <span class="course-tile-sub">${escapeHtml(subText)}</span>
        </div>
        <div class="course-tile-foot">
          <div class="course-tile-bar-track"><span class="course-tile-bar" style="width:${pct}%"></span></div>
          <span>${done} / ${total} 项</span>
          <span class="course-tile-foot-arrow">›</span>
        </div>
      `;
      tile.addEventListener("click", () => {
        haptic("selection");
        openQuestDetail(c.id);
      });
      coursesGrid.appendChild(tile);
    }

    if (visibleCourses.length === 0) {
      if (!showArchivedQuests) {
        const addTile = document.createElement("button");
        addTile.type = "button";
        addTile.className = "course-tile-add";
        addTile.style.gridColumn = "1 / -1";
        addTile.innerHTML = `<span class="course-tile-add-plus">+</span><span>添加第一门课程</span>`;
        addTile.addEventListener("click", () => {
          haptic("selection");
          openNewQuestEditor("course");
        });
        coursesGrid.appendChild(addTile);
      } else {
        coursesGrid.innerHTML = `<div class="log-empty" style="grid-column:1/-1;">还没有已归档的课程。</div>`;
      }
    }
  }

  // 2. Non-Course Personal Goals / Habits List
  const questsList = document.getElementById("quests-list");
  questsList.innerHTML = "";

  if (visibleGoals.length === 0) {
    questsList.innerHTML = `<li class="log-empty">${showArchivedQuests ? "还没有已归档的目标。" : "还没有个人目标，点右上角 + 新建。"}</li>`;
  } else {
    for (const q of visibleGoals) {
      const pct = computeQuestPct(q);
      const isSingle = (q.subtasks || []).length === 1;
      const singleSub = isSingle ? q.subtasks[0] : null;
      const isArchived = q.status === "archived";

      const rightMetric = isSingle && !isArchived
        ? `${singleSub.current} / ${singleSub.target}<span>${escapeHtml(singleSub.unit || "")}</span>`
        : `${pct}%`;

      const subHint = isArchived
        ? (q.archivedAt ? `${q.archivedAt} 归档` : "已归档")
        : (!isSingle ? `${q.subtasks.length} 项细分` : "");

      const r = 13;
      const circ = 2 * Math.PI * r;
      const offset = circ * (1 - Math.min(100, Math.max(0, pct)) / 100);
      const ringColor = isArchived ? "#727280" : "#E60012";
      const miniRingHtml = `
        <svg class="quest-mini-ring" viewBox="0 0 34 34" aria-label="${pct}%">
          <circle cx="17" cy="17" r="${r}" fill="none" stroke="#23232D" stroke-width="3.5" />
          <circle cx="17" cy="17" r="${r}" fill="none" stroke="${ringColor}" stroke-width="3.5"
            stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"
            transform="rotate(-90 17 17)" />
          <text x="17" y="20" text-anchor="middle" fill="#FFFFFF" font-size="9" font-weight="900">${pct}</text>
        </svg>
      `;

      const li = document.createElement("li");
      li.className = `quest-item${isArchived ? " is-archived" : ""}`;
      li.innerHTML = `
        <div class="quest-top">
          <div class="quest-title-wrap">
            <span class="quest-title">${escapeHtml(q.title)}</span>
            ${subHint ? `<span class="quest-subcount">${escapeHtml(subHint)}</span>` : ""}
          </div>
          <div class="quest-right">
            ${isSingle && !isArchived ? `<span class="quest-count">${rightMetric}</span>` : miniRingHtml}
            ${isSingle && !isArchived ? `<button type="button" class="quest-step-btn" aria-label="${escapeHtml(q.title)} 进度加一">+1</button>` : ""}
            <span class="quest-chevron">›</span>
          </div>
        </div>
        <div class="quest-track"><div class="quest-fill" style="width:${pct}%"></div></div>
      `;

      const stepBtn = li.querySelector(".quest-step-btn");
      if (stepBtn) {
        stepBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          stepSubtask(q.id, singleSub.id, 1);
        });
      }
      li.addEventListener("click", () => openQuestDetail(q.id));
      questsList.appendChild(li);
    }
  }

  const logEl = document.getElementById("activity-log");
  logEl.innerHTML = "";
  if (appState.logs.length === 0) {
    logEl.innerHTML = `<li class="log-empty-art"><img src="./assets/landmarks/explore-rooftop.png" alt="" /><span>完成任意行动后点亮足迹</span></li>`;
    return;
  }

  const todayKey = getBeijingNow().dateKey;
  for (const item of appState.logs.slice(0, 4)) {
    const statLabel = STAT_META.find((s) => s.id === item.stat)?.label || "";
    const dateLabel = item.date === todayKey ? "今天" : item.date.slice(5);
    const li = document.createElement("li");
    li.className = "log-item";
    li.innerHTML = `
      <div>
        <span class="log-main">${escapeHtml(item.locationName)} · ${escapeHtml(item.activityName)}</span>
        <span class="log-sub">${escapeHtml(dateLabel)}</span>
      </div>
      <span class="log-gain">${escapeHtml(statLabel)} +${item.points}</span>
    `;
    logEl.appendChild(li);
  }
}

/* ==========================================================================
   SUB-VIEW: QUEST DETAIL & FRAMELESS EDITOR
   ========================================================================== */
function openQuestDetail(questId, startInEdit = false) {
  activeQuestId = questId;
  isEditingQuest = startInEdit;
  isCreatingQuest = false;
  deleteConfirmArmed = false;
  switchView("quest");
}

function openNewQuestEditor(defaultKind = "goal") {
  activeQuestId = null;
  isCreatingQuest = true;
  isEditingQuest = true;
  editDraftKind = defaultKind === "course" ? "course" : "goal";
  deleteConfirmArmed = false;
  switchView("quest");
}

function renderQuestRingSvg(pct, isArchived) {
  const svg = document.getElementById("quest-ring-svg");
  const r = 52;
  const cx = 70;
  const cy = 70;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ * (1 - Math.min(100, Math.max(0, pct)) / 100);
  const strokeColor = isArchived ? "#727280" : "#E60012";

  svg.innerHTML = `
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#222229" stroke-width="13"/>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${strokeColor}" stroke-width="13"
      stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${dashOffset.toFixed(2)}"
      transform="rotate(-90 ${cx} ${cy})"/>
    <text x="${cx}" y="${cy + 12}" text-anchor="middle" font-family="Anton, Impact, sans-serif"
      font-size="36" fill="#FFFFFF">${pct}<tspan font-size="18" fill="${strokeColor}">%</tspan></text>
  `;
}

function renderQuestDetail() {
  const readWrap = document.getElementById("quest-read-mode");
  const editForm = document.getElementById("quest-edit-mode");
  const editToggle = document.getElementById("btn-quest-edit");

  if (isEditingQuest) {
    readWrap.classList.add("is-hidden");
    editForm.classList.remove("is-hidden");
    editToggle.classList.add("is-hidden");
    populateQuestEditor();
    return;
  }

  const quest = getQuests().find((q) => q.id === activeQuestId);
  if (!quest) {
    switchView("status");
    return;
  }

  readWrap.classList.remove("is-hidden");
  editForm.classList.add("is-hidden");
  editToggle.classList.remove("is-hidden");

  const pct = computeQuestPct(quest);
  const isArchived = quest.status === "archived";
  const statLabel = STAT_META.find((s) => s.id === quest.stat)?.label || "工程";

  renderQuestRingSvg(pct, isArchived);
  document.getElementById("quest-detail-title").textContent = quest.title;
  const kindLabel = quest.kind === "course" ? "在学课程" : "个人目标";
  const metaParts = [kindLabel, quest.subtitle || `${statLabel} · ${quest.subtasks.length} 项细分`].filter(Boolean);
  document.getElementById("quest-detail-meta").textContent = metaParts.join(" · ");

  const badge = document.getElementById("quest-archived-badge");
  if (isArchived) {
    badge.textContent = quest.archivedAt ? `已归档 · ${quest.archivedAt}` : "已归档";
    badge.classList.remove("is-hidden");
  } else {
    badge.classList.add("is-hidden");
  }

  const list = document.getElementById("quest-subtasks-list");
  list.innerHTML = "";
  for (const sub of quest.subtasks) {
    const targetVal = Math.max(1, Number(sub.target) || 1);
    const curVal = Math.max(0, Number(sub.current) || 0);
    const subPct = Math.min(100, Math.round((curVal / targetVal) * 100));
    const atMin = curVal <= 0;
    const atMax = curVal >= targetVal;
    const li = document.createElement("li");
    li.className = "subtask-row";
    li.innerHTML = `
      <div class="subtask-top">
        <span class="subtask-label">${escapeHtml(sub.label)}</span>
        <div class="subtask-controls">
          <span class="subtask-ratio">${curVal} / ${targetVal}<span>${escapeHtml(sub.unit || "")}</span></span>
          ${!isArchived ? `<button type="button" class="stepper-minus" aria-label="减一"${atMin ? " disabled" : ""}>−</button><button type="button" class="quest-step-btn" aria-label="加一"${atMax ? " disabled" : ""}>${atMax ? "满" : "+1"}</button>` : ""}
        </div>
      </div>
      <div class="quest-track"><div class="quest-fill" style="width:${subPct}%;${isArchived ? "background:#5C5C66;" : ""}"></div></div>
    `;
    if (!isArchived) {
      li.querySelector(".stepper-minus").addEventListener("click", () => stepSubtask(quest.id, sub.id, -1));
      li.querySelector(".quest-step-btn").addEventListener("click", () => stepSubtask(quest.id, sub.id, 1));
    }
    list.appendChild(li);
  }

  const archiveBtn = document.getElementById("btn-quest-archive");
  archiveBtn.textContent = isArchived ? "恢复进行中" : "归档封存";
}

function stepSubtask(questId, subId, delta) {
  const quest = getQuests().find((q) => q.id === questId);
  if (!quest || quest.status === "archived") return;
  const sub = quest.subtasks.find((s) => s.id === subId);
  if (!sub) return;

  const target = Math.max(1, Number(sub.target) || 1);
  const cur = Math.max(0, Number(sub.current) || 0);
  if (delta > 0 && cur >= target) {
    showToast(`${sub.label} 已达目标上限`, `${cur}/${target}`);
    return;
  }
  const next = delta > 0
    ? Math.min(target, cur + delta)
    : Math.max(0, cur + delta);
  if (next === cur) return;
  sub.current = next;

  if (delta > 0) {
    const statKey = quest.stat || "engineering";
    const rainBonus = currentWeather.kind === "rain" ? 1 : 0;
    const pts = (quest.pointsPerStep || 2) + rainBonus;
    const beforeLv = xpToLevelInfo(appState.stats[statKey] || 0).lv;
    appState.stats[statKey] = (appState.stats[statKey] || 0) + pts;
    const afterLv = xpToLevelInfo(appState.stats[statKey]).lv;

    const todayKey = getBeijingNow().dateKey;
    const mergeKey = `${todayKey}|${quest.id}|${sub.id}`;
    const existingLog = appState.logs.find((l) => l.mergeKey === mergeKey);
    if (existingLog) {
      existingLog.stepCount = (existingLog.stepCount || 1) + 1;
      existingLog.points += pts;
      existingLog.activityName = `${sub.label} +${existingLog.stepCount}`;
      appState.logs = [existingLog, ...appState.logs.filter((l) => l !== existingLog)];
    } else {
      appState.logs.unshift({
        mergeKey,
        stepCount: 1,
        date: todayKey,
        slotId: "quest",
        locationName: quest.title,
        activityName: `${sub.label} +1`,
        stat: statKey,
        points: pts
      });
    }
    appState.logs = appState.logs.slice(0, 40);

    const statLabel = STAT_META.find((s) => s.id === statKey)?.label || "属性";
    triggerStatNoteBurst(statKey, pts, afterLv > beforeLv, afterLv, rainBonus > 0);
    if (afterLv > beforeLv) {
      haptic("success");
      showToast(`${statLabel} 升级`, `Lv.${afterLv}`);
    } else {
      haptic("medium");
      showToast(`${quest.title} · ${sub.label}`, `${next}/${sub.target}`);
    }
  } else {
    haptic("light");
    showToast(`${sub.label} 已调回`, `${next}/${sub.target}`);
  }

  saveState();
  renderAll();
}

function syncQuestKindButtons() {
  document.querySelectorAll("#edit-quest-kind .quest-kind-btn").forEach((btn) => {
    btn.classList.toggle("is-picked", btn.dataset.kind === editDraftKind);
  });
  const subGroup = document.getElementById("edit-quest-subtitle-group");
  if (subGroup) subGroup.classList.toggle("is-hidden", editDraftKind !== "course");
}

function populateQuestEditor() {
  const existing = isCreatingQuest ? null : getQuests().find((q) => q.id === activeQuestId);
  editDraftKind = existing ? (existing.kind === "course" ? "course" : "goal") : editDraftKind;
  document.getElementById("edit-quest-title").value = existing ? existing.title : "";
  const subInput = document.getElementById("edit-quest-subtitle");
  if (subInput) subInput.value = existing ? (existing.subtitle || "") : "";
  editDraftStat = existing ? existing.stat : (editDraftKind === "course" ? "study" : "fitness");

  syncQuestKindButtons();
  renderStatPicker();

  const container = document.getElementById("edit-subtasks-container");
  container.innerHTML = "";
  const defaultSub = editDraftKind === "course"
    ? { id: `sub-${Date.now()}`, label: "Assignments", current: 0, target: 20, unit: "个" }
    : { id: `sub-${Date.now()}`, label: "打卡次数", current: 0, target: 20, unit: "次" };
  const subs = existing?.subtasks?.length ? existing.subtasks : [defaultSub];
  for (const s of subs) {
    container.appendChild(createSubtaskEditRow(s));
  }

  const delBtn = document.getElementById("btn-quest-delete");
  delBtn.classList.toggle("is-hidden", isCreatingQuest);
  delBtn.textContent = deleteConfirmArmed ? "确认删除？" : (editDraftKind === "course" ? "删除课程" : "删除目标");
  delBtn.classList.toggle("is-confirming", deleteConfirmArmed);
}

function renderStatPicker() {
  const row = document.getElementById("edit-quest-stats");
  row.innerHTML = "";
  for (const s of STAT_META) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `stat-pick-btn${s.id === editDraftStat ? " is-picked" : ""}`;
    btn.textContent = s.label;
    btn.addEventListener("click", () => {
      editDraftStat = s.id;
      renderStatPicker();
    });
    row.appendChild(btn);
  }
}

function createSubtaskEditRow(sub = { label: "", current: 0, target: 10, unit: "节" }) {
  const div = document.createElement("div");
  div.className = "edit-subtask-row";
  div.dataset.subId = sub.id || `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  div.innerHTML = `
    <input class="line-input" data-field="label" type="text" placeholder="子项名" value="${escapeHtml(sub.label || "")}" required />
    <input class="line-input" data-field="current" type="number" min="0" placeholder="当前" value="${Number(sub.current) || 0}" required />
    <input class="line-input" data-field="target" type="number" min="1" placeholder="目标" value="${Number(sub.target) || 10}" required />
    <input class="line-input" data-field="unit" type="text" placeholder="单位" value="${escapeHtml(sub.unit || "")}" />
    <button type="button" class="edit-subtask-remove" aria-label="删除子项">×</button>
  `;
  div.querySelector(".edit-subtask-remove").addEventListener("click", () => {
    const parent = div.parentElement;
    if (parent && parent.children.length > 1) {
      div.remove();
    } else {
      showToast("至少保留 1 条子进度");
    }
  });
  return div;
}

function saveQuestEditor(ev) {
  ev.preventDefault();
  const title = document.getElementById("edit-quest-title").value.trim();
  if (!title) return;

  const rows = [...document.querySelectorAll("#edit-subtasks-container .edit-subtask-row")];
  const subtasks = rows
    .map((row) => ({
      id: row.dataset.subId,
      label: row.querySelector('[data-field="label"]').value.trim() || "进度",
      current: Math.max(0, Number(row.querySelector('[data-field="current"]').value) || 0),
      target: Math.max(1, Number(row.querySelector('[data-field="target"]').value) || 1),
      unit: row.querySelector('[data-field="unit"]').value.trim()
    }))
    .filter((s) => s.label);

  if (subtasks.length === 0) return;

  const subtitle = (document.getElementById("edit-quest-subtitle")?.value || "").trim();
  const quests = getQuests();
  if (isCreatingQuest) {
    const newId = `q-${Date.now().toString(36)}`;
    quests.unshift({
      id: newId,
      kind: editDraftKind,
      title,
      subtitle: editDraftKind === "course" ? subtitle : "",
      stat: editDraftStat,
      pointsPerStep: 2,
      status: "active",
      archivedAt: null,
      subtasks
    });
    activeQuestId = newId;
    showArchivedQuests = false;
    showToast(editDraftKind === "course" ? "已添加课程" : "已新建目标", title);
  } else {
    const q = quests.find((item) => item.id === activeQuestId);
    if (q) {
      q.kind = editDraftKind;
      q.title = title;
      q.subtitle = editDraftKind === "course" ? subtitle : "";
      q.stat = editDraftStat;
      q.subtasks = subtasks;
      showToast(editDraftKind === "course" ? "课程已更新" : "目标已更新", title);
    }
  }

  isCreatingQuest = false;
  isEditingQuest = false;
  saveState();
  renderQuestDetail();
}

function toggleArchiveActiveQuest() {
  const quest = getQuests().find((q) => q.id === activeQuestId);
  if (!quest) return;
  if (quest.status === "archived") {
    quest.status = "active";
    quest.archivedAt = null;
    showToast("已恢复进行中", quest.title);
  } else {
    quest.status = "archived";
    quest.archivedAt = getBeijingNow().dateKey;
    showToast("已归档封存", `${computeQuestPct(quest)}%`);
  }
  deleteConfirmArmed = false;
  saveState();
  renderQuestDetail();
}

function deleteActiveQuest() {
  if (!deleteConfirmArmed) {
    deleteConfirmArmed = true;
    const delBtn = document.getElementById("btn-quest-delete");
    delBtn.textContent = "确认删除？";
    delBtn.classList.add("is-confirming");
    return;
  }
  const quests = getQuests();
  const idx = quests.findIndex((q) => q.id === activeQuestId);
  if (idx !== -1) {
    const [removed] = quests.splice(idx, 1);
    saveState();
    showToast("已删除委托", removed.title);
  }
  deleteConfirmArmed = false;
  isEditingQuest = false;
  activeQuestId = null;
  switchView("status");
}

function renderRadarSvg(values) {
  const svg = document.getElementById("status-radar");
  svg.innerHTML = "";

  const cx = 150;
  const cy = 124;
  const maxR = 78;
  const maxVal = Math.max(8, ...values);
  const count = STAT_META.length;

  const pointAt = (idx, radius) => {
    const angle = (-Math.PI / 2) + (idx * 2 * Math.PI) / count;
    return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius];
  };

  for (const ratio of [0.35, 0.7, 1]) {
    const pts = STAT_META.map((_, i) => pointAt(i, maxR * ratio).join(",")).join(" ");
    const poly = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
    poly.setAttribute("points", pts);
    poly.setAttribute("fill", "none");
    poly.setAttribute("stroke", ratio === 1 ? "#3F3F48" : "#222229");
    poly.setAttribute("stroke-width", ratio === 1 ? "1.6" : "1");
    svg.appendChild(poly);
  }

  for (let i = 0; i < count; i++) {
    const [x2, y2] = pointAt(i, maxR);
    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", cx);
    line.setAttribute("y1", cy);
    line.setAttribute("x2", x2);
    line.setAttribute("y2", y2);
    line.setAttribute("stroke", "#25252C");
    line.setAttribute("stroke-width", "1");
    svg.appendChild(line);
  }

  const dataPts = values
    .map((v, i) => pointAt(i, (0.28 + 0.72 * (v / maxVal)) * maxR).join(","))
    .join(" ");
  const dataPoly = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
  dataPoly.setAttribute("points", dataPts);
  dataPoly.setAttribute("fill", "#E60012");
  dataPoly.setAttribute("fill-opacity", "0.9");
  svg.appendChild(dataPoly);

  STAT_META.forEach((stat, i) => {
    const [lx, ly] = pointAt(i, maxR + 22);
    const txt = document.createElementNS("http://www.w3.org/2000/svg", "text");
    txt.setAttribute("x", lx);
    txt.setAttribute("y", ly + 4);
    txt.setAttribute("text-anchor", "middle");
    txt.setAttribute("fill", "#FFFFFF");
    txt.setAttribute("font-size", "14");
    txt.setAttribute("font-weight", "900");
    txt.textContent = stat.label;
    svg.appendChild(txt);
  });
}

/* ==========================================================================
   PALACE / EXAM COUNTDOWN QUEUE & CLEAR ARCHIVE
   ========================================================================== */
function computeDaysDiff(fromDateKey, toDateKey) {
  const [fy, fm, fd] = String(fromDateKey || "").split("-").map(Number);
  const [ty, tm, td] = String(toDateKey || "").split("-").map(Number);
  if (!fy || !ty) return 0;
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
}

function getPalaces() {
  if (!Array.isArray(appState.palaces)) {
    const seed = scheduleData?.countdown;
    appState.palaces = seed
      ? [{
          id: seed.id || "palace-seed",
          title: seed.title || "目标日",
          targetDate: seed.targetDate || "2026-12-19",
          status: "active",
          clearedAt: null
        }]
      : [];
    saveState();
  }
  return appState.palaces;
}

function getActivePalacesSorted() {
  return getPalaces()
    .filter((p) => p.status !== "cleared")
    .sort((a, b) => String(a.targetDate).localeCompare(String(b.targetDate)));
}

function getPrimaryPalace(referenceDateKey) {
  const active = getActivePalacesSorted();
  if (active.length === 0) return null;
  const upcoming = active.find((p) => computeDaysDiff(referenceDateKey, p.targetDate) >= 0);
  return upcoming || active[active.length - 1];
}

function openPalaceView() {
  const dateInput = document.getElementById("input-palace-date");
  if (dateInput && !dateInput.value) {
    dateInput.value = shiftDateKey(getBeijingNow().dateKey, 14);
  }
  switchView("palace");
}

function renderPalaceView() {
  const activeList = document.getElementById("palace-active-list");
  const clearedSection = document.getElementById("palace-cleared-section");
  const clearedList = document.getElementById("palace-cleared-list");
  const clearedCount = document.getElementById("palace-cleared-count");
  if (!activeList || !clearedList) return;

  const todayKey = getBeijingNow().dateKey;
  const active = getActivePalacesSorted();
  const cleared = getPalaces()
    .filter((p) => p.status === "cleared")
    .sort((a, b) => String(b.clearedAt || b.targetDate).localeCompare(String(a.clearedAt || a.targetDate)));

  activeList.innerHTML = "";
  if (active.length === 0) {
    activeList.innerHTML = `<li class="palace-empty">当前没有进行中的倒计时，在上面加一场考试或阶段目标吧。</li>`;
  } else {
    for (const p of active) {
      const diff = computeDaysDiff(todayKey, p.targetDate);
      const daysLabel = diff > 0 ? `${diff}天` : diff === 0 ? "今天" : "已到期";
      const daysClass = diff < 0 ? "palace-days is-overdue" : "palace-days";
      const remTicks = diff <= 0 ? 0 : Math.max(1, Math.min(10, Math.ceil((diff / 30) * 10)));
      const meterHtml = Array.from({ length: 10 }, (_, idx) => `<span class="palace-meter-tick${idx >= 10 - remTicks ? " is-left" : ""}"></span>`).join("");
      const li = document.createElement("li");
      li.className = "palace-item";
      li.innerHTML = `
        <div class="palace-item-main">
          <span class="${daysClass}">${escapeHtml(daysLabel)}</span>
          <div class="palace-info">
            <span class="palace-title">${escapeHtml(p.title)}</span>
            <span class="palace-meter" aria-label="${escapeHtml(p.targetDate)}">${meterHtml}</span>
          </div>
        </div>
        <div class="palace-actions">
          <button type="button" class="palace-clear-btn">CLEAR</button>
          <button type="button" class="plain-link plain-link-muted" aria-label="删除">×</button>
        </div>
      `;
      li.querySelector(".palace-clear-btn").addEventListener("click", () => {
        p.status = "cleared";
        p.clearedAt = todayKey;
        saveState();
        haptic("heavy");
        showToast("已攻克", `${p.title} · CLEAR`);
        renderToday();
        renderPalaceView();
      });
      li.querySelector(".plain-link-muted").addEventListener("click", () => {
        appState.palaces = getPalaces().filter((item) => item.id !== p.id);
        saveState();
        haptic("light");
        renderToday();
        renderPalaceView();
      });
      activeList.appendChild(li);
    }
  }

  clearedSection.classList.toggle("is-hidden", cleared.length === 0);
  if (clearedCount) clearedCount.textContent = String(cleared.length);
  clearedList.innerHTML = "";
  for (const p of cleared) {
    const li = document.createElement("li");
    li.className = "palace-item is-cleared";
    li.innerHTML = `
      <div class="palace-item-main">
        <span class="palace-days is-cleared">CLEAR</span>
        <div class="palace-info">
          <span class="palace-title">${escapeHtml(p.title)}</span>
          <span class="palace-date">${escapeHtml(p.targetDate)}</span>
        </div>
      </div>
      <div class="palace-actions">
        <button type="button" class="plain-link palace-review-btn">复盘 ›</button>
        <button type="button" class="plain-link plain-link-muted palace-restore-btn">恢复</button>
        <button type="button" class="plain-link plain-link-muted palace-del-btn" aria-label="删除">×</button>
      </div>
    `;
    li.querySelector(".palace-review-btn").addEventListener("click", () => {
      triggerNaviPhaseReview(p.title);
    });
    li.querySelector(".palace-restore-btn").addEventListener("click", () => {
      p.status = "active";
      p.clearedAt = null;
      saveState();
      haptic("selection");
      renderToday();
      renderPalaceView();
    });
    li.querySelector(".palace-del-btn").addEventListener("click", () => {
      appState.palaces = getPalaces().filter((item) => item.id !== p.id);
      saveState();
      haptic("light");
      renderToday();
      renderPalaceView();
    });
    clearedList.appendChild(li);
  }
}

/* ==========================================================================
   VIEW 3: P5 SNS STRATEGIST CHAT
   ========================================================================== */
function formatBeijingHHMM(bjNow) {
  return `${String(bjNow.hour).padStart(2, "0")}:${String(bjNow.minute).padStart(2, "0")}`;
}

function buildSnsContextSnapshot() {
  const bjNow = getBeijingNow();
  const todayKey = bjNow.dateKey;
  const { dow } = parseDateKey(todayKey);
  const currentIdx = getSlotIndexByHour(bjNow.hour);
  const currentSlot = scheduleData.slots[currentIdx] || scheduleData.slots[0];
  const remainingSlots = scheduleData.slots.slice(currentIdx).map((s) => ({ id: s.id, label: s.label }));

  const activePalaces = getActivePalacesSorted();
  const clearedPalaces = getPalaces().filter((p) => p.status === "cleared");
  const primaryPalace = getPrimaryPalace(todayKey);
  const diffDays = primaryPalace ? computeDaysDiff(todayKey, primaryPalace.targetDate) : 0;
  const countdownText = primaryPalace
    ? (diffDays > 0 ? `还剩 ${diffDays} 天` : diffDays === 0 ? "就是今天" : "已到期")
    : "已全部攻克";

  const palaceLines = [];
  for (const p of activePalaces) {
    const d = computeDaysDiff(todayKey, p.targetDate);
    const tag = d > 0 ? `剩 ${d} 天` : d === 0 ? "今天" : "已到期";
    palaceLines.push(`- [进行中] ${p.title}（${p.targetDate}，${tag}）`);
  }
  for (const p of clearedPalaces.slice(0, 5)) {
    palaceLines.push(`- [已攻克 CLEAR] ${p.title}（${p.targetDate}）`);
  }

  const dayTpl = getEffectiveDayTemplate(todayKey);
  const slotLines = [];
  for (const s of scheduleData.slots) {
    const courses = dayTpl[s.id] || [];
    const custom = getSlotItems(todayKey, s.id);
    const parts = [];
    for (const c of courses) {
      parts.push(`[课] ${c.time || ""} ${c.title}${c.location ? `(${c.location})` : ""}`);
    }
    for (const it of custom) {
      parts.push(`[${it.done ? "已完成" : "待做"}] ${it.text}${it.locationName ? `@${it.locationName}` : ""}`);
    }
    slotLines.push(`- ${s.label}(${s.id}): ${parts.length ? parts.join("；") : "空闲"}`);
  }

  const reminderLines = [];
  if (Array.isArray(nativeRemindersItems) && nativeRemindersItems.length > 0) {
    const todayRems = nativeRemindersItems.filter((r) => r.dueDateKey === todayKey && !r.isCompleted);
    const inboxRems = getInboxReminders();
    for (const r of todayRems.slice(0, 8)) {
      reminderLines.push(`- [今日提醒] ${r.title}${r.dueHHMM ? ` (${r.dueHHMM})` : ""}`);
    }
    for (const r of inboxRems.slice(0, 10)) {
      reminderLines.push(`- [收件箱未排期] ${r.title}${r.listTitle ? ` (${r.listTitle})` : ""}`);
    }
  }

  const allQuests = getQuests();
  const activeQuests = allQuests
    .filter((q) => q.status !== "archived")
    .map((q) => ({
      ...q,
      pct: computeQuestPct(q)
    }));
  const archivedQuests = allQuests
    .filter((q) => q.status === "archived")
    .map((q) => ({
      ...q,
      pct: computeQuestPct(q)
    }));

  const formatQuestLine = (q) => {
    const subs = (q.subtasks || []).map((s) => `${s.label} ${s.current}/${s.target}${s.unit || ""}`).join("，");
    const subTitle = q.subtitle ? ` (${q.subtitle})` : "";
    return `- ${q.title}${subTitle} [id:${q.id}, 总进度 ${q.pct}%]: ${subs || "无细分项"}`;
  };
  const courseLines = activeQuests.filter((q) => q.kind === "course").map(formatQuestLine);
  const goalLines = activeQuests.filter((q) => q.kind !== "course").map(formatQuestLine);
  const questLines = activeQuests.map(formatQuestLine);
  const archivedQuestLines = archivedQuests.slice(0, 6).map((q) => `- ${q.title}（已归档，完成度 ${q.pct}%）`);

  const memories = getNaviMemories();
  const memoriesSummary = memories.length
    ? memories.map((m) => `- [id:${m.id}] ${m.text}`).join("\n")
    : "";

  const activeThreadId = snsThreadStore?.activeThreadId;
  const recentThreadLines = (snsThreadStore?.threads || [])
    .filter((t) => t.id !== activeThreadId && (t.messages || []).some((m) => !m.isError))
    .slice(0, 3)
    .map((t) => t.digest || deriveThreadDigest(t))
    .filter(Boolean)
    .map((d) => `- ${d}`);

  const weekAgoKey = shiftDateKey(todayKey, -6);
  const recentLogs = (appState.logs || []).filter((l) => l.date >= weekAgoKey);
  const recentLogLines = recentLogs.slice(0, 14).map((l) => {
    const statLabel = STAT_META.find((s) => s.id === l.stat)?.label || "";
    const locPrefix = l.locationName && l.locationName !== l.activityName ? `${l.locationName} · ` : "";
    return `- ${l.date} ${locPrefix}${l.activityName}${statLabel ? `（${statLabel}+${l.points}）` : ""}`;
  });

  const locLines = getLocations()
    .filter((l) => l.unlocked)
    .map((l) => {
      const opts = getLocationActivities(l.id).map((o) => o.name).join("、");
      return `- ${l.name} (id:${l.id}): ${opts || "自由添加"}`;
    });

  const recentMap = getRecent14DayStats();
  const statLines = STAT_META.map((s) => {
    const lv = xpToLevelInfo(appState.stats[s.id] || 0).lv;
    return `${s.label} Lv.${lv}(近14天+${recentMap[s.id] || 0})`;
  }).join(" / ");

  return {
    dateKey: todayKey,
    weekday: `周${WEEKDAY_KANJI[dow]}`,
    timeHHMM: formatBeijingHHMM(bjNow),
    currentSlotId: currentSlot.id,
    currentSlotLabel: currentSlot.label,
    remainingSlots,
    weatherLabel: currentWeather.label || "晴",
    weatherTemp: currentWeather.temp,
    rainBonus: currentWeather.kind === "rain",
    countdownTitle: primaryPalace?.title || "下一目标",
    countdownText,
    palacesSummary: palaceLines.join("\n"),
    todaySlotsSummary: slotLines.join("\n"),
    remindersSummary: reminderLines.join("\n"),
    coursesSummary: courseLines.join("\n"),
    goalsSummary: goalLines.join("\n"),
    questsSummary: questLines.join("\n"),
    archivedQuestsSummary: archivedQuestLines.join("\n"),
    memoriesSummary,
    recentThreadsSummary: recentThreadLines.join("\n"),
    recentLogsSummary: recentLogLines.join("\n"),
    locationsSummary: locLines.join("\n"),
    statsSummary: statLines,
    activeQuests
  };
}

function getNaviGreetingLines(snapshot) {
  const slotGreet = {
    morning: "早安。",
    lunch: "午饭时间到了。",
    afternoon: "下午好。",
    evening: "晚上好。"
  }[snapshot.currentSlotId] || "嗨，我在。";
  const topQuest = snapshot.activeQuests?.[0];
  const palaceHint = snapshot.countdownTitle && snapshot.countdownTitle !== "下一目标" && snapshot.countdownText !== "已到期"
    ? `距离「${snapshot.countdownTitle}」${snapshot.countdownText}，`
    : "";
  const secondLine = topQuest
    ? `${palaceHint}想一起把「${topQuest.title}」或复习拆成几个好上手的小步骤，还是先顺一下接下来的安排？`
    : `${palaceHint}说说你现在最想推进的事，或者想轻松一下，我们一步步来排。`;
  return [slotGreet + secondLine];
}

function renderKatexMath(rawTex, displayMode = false) {
  const tex = String(rawTex || "").trim();
  if (!tex) return "";
  if (typeof window !== "undefined" && window.katex && typeof window.katex.renderToString === "function") {
    try {
      return window.katex.renderToString(tex, {
        displayMode: Boolean(displayMode),
        throwOnError: false,
        strict: false,
        trust: false,
        output: "html"
      });
    } catch {
      // Fall through to escaped fallback
    }
  }
  return displayMode
    ? `<pre class="md-code-block"><code>${escapeHtml(tex)}</code></pre>`
    : `<code>${escapeHtml(tex)}</code>`;
}

function formatInlineMarkdown(raw) {
  const tokens = [];
  const stash = (html) => {
    const idx = tokens.length;
    tokens.push(html);
    return `\u0000TOK${idx}\u0000`;
  };

  let src = String(raw || "");
  // 1. Protect inline code spans first (never parse LaTeX or markdown inside code)
  src = src.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${escapeHtml(code)}</code>`));

  // 2. Protect inline LaTeX: \( ... \) and $ ... $ (guarding against currency like "$5 and $12")
  src = src.replace(/\\\((.+?)\\\)/g, (_, tex) => {
    if (!tex.trim()) return _;
    return stash(`<span class="md-math-inline">${renderKatexMath(tex, false)}</span>`);
  });
  src = src.replace(/(^|[^\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g, (full, prefix, tex) => {
    if (!tex.trim()) return full;
    return `${prefix}${stash(`<span class="md-math-inline">${renderKatexMath(tex, false)}</span>`)}`;
  });

  // 3. Escape remaining plain text, then format links, bold, italic
  let s = escapeHtml(src);
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (full, label, href) => {
    const cleanHref = href.replace(/&amp;/g, "&");
    if (/^https?:\/\//i.test(cleanHref)) {
      return stash(`<a class="md-link" href="${href}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    }
    if (/^(file:\/\/|\/)/i.test(cleanHref)) {
      return stash(`<code>${label}</code>`);
    }
    return full;
  });
  s = s.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
  s = s.replace(/\u0000TOK(\d+)\u0000/g, (_, i) => tokens[Number(i)] || "");
  return s;
}

function renderSafeMarkdown(text) {
  const src = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!src) return "";

  // 1. Extract fenced code blocks first
  const codeSegments = [];
  const fenceRe = /```(?:[a-zA-Z0-9_-]+)?\n([\s\S]*?)```/g;
  let lastIdx = 0;
  let match;
  while ((match = fenceRe.exec(src)) !== null) {
    if (match.index > lastIdx) codeSegments.push({ type: "md", text: src.slice(lastIdx, match.index) });
    codeSegments.push({ type: "code", text: match[1].replace(/\n$/, "") });
    lastIdx = fenceRe.lastIndex;
  }
  if (lastIdx < src.length) codeSegments.push({ type: "md", text: src.slice(lastIdx) });

  // 2. Inside non-code segments, extract display math blocks ($$...$$ and \[...\])
  const segments = [];
  const displayMathRe = /(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$|\\\[([\s\S]+?)\\\]/g;
  for (const seg of codeSegments) {
    if (seg.type !== "md") {
      segments.push(seg);
      continue;
    }
    let mLast = 0;
    let mMatch;
    displayMathRe.lastIndex = 0;
    while ((mMatch = displayMathRe.exec(seg.text)) !== null) {
      const tex = (mMatch[1] ?? mMatch[2] ?? "").trim();
      if (!tex) continue;
      if (mMatch.index > mLast) segments.push({ type: "md", text: seg.text.slice(mLast, mMatch.index) });
      segments.push({ type: "math", text: tex });
      mLast = displayMathRe.lastIndex;
    }
    if (mLast < seg.text.length) segments.push({ type: "md", text: seg.text.slice(mLast) });
  }

  const out = [];
  for (const seg of segments) {
    if (seg.type === "code") {
      out.push(`<pre class="md-code-block"><code>${escapeHtml(seg.text)}</code></pre>`);
      continue;
    }
    if (seg.type === "math") {
      out.push(`<div class="md-math-block">${renderKatexMath(seg.text, true)}</div>`);
      continue;
    }

    const lines = seg.text.split("\n");
    let listTag = "";
    let paraBuf = [];

    const flushPara = () => {
      if (!paraBuf.length) return;
      out.push(`<p class="md-p">${paraBuf.map(formatInlineMarkdown).join("<br>")}</p>`);
      paraBuf = [];
    };
    const closeList = () => {
      if (!listTag) return;
      out.push(`</${listTag}>`);
      listTag = "";
    };

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) {
        flushPara();
        closeList();
        continue;
      }

      const hMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
      if (hMatch) {
        flushPara();
        closeList();
        out.push(`<div class="md-heading">${formatInlineMarkdown(hMatch[1])}</div>`);
        continue;
      }

      const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
      if (ulMatch) {
        flushPara();
        if (listTag !== "ul") {
          closeList();
          listTag = "ul";
          out.push(`<ul class="md-list">`);
        }
        out.push(`<li>${formatInlineMarkdown(ulMatch[1])}</li>`);
        continue;
      }

      const olMatch = trimmed.match(/^\d+[.)]\s+(.+)$/);
      if (olMatch) {
        flushPara();
        if (listTag !== "ol") {
          closeList();
          listTag = "ol";
          out.push(`<ol class="md-list">`);
        }
        out.push(`<li>${formatInlineMarkdown(olMatch[1])}</li>`);
        continue;
      }

      closeList();
      paraBuf.push(trimmed);
    }

    flushPara();
    closeList();
  }

  return out.join("");
}

function splitBubbleLines(text) {
  const cleaned = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!cleaned) return [""];
  // Never shatter markdown lists, headings, code blocks, or display LaTeX into fragmented bubbles!
  if (/(^|\n)\s*([-*•]|\d+[.)]|#{1,3}\s|```|\$\$|\\\[)/.test(cleaned)) {
    return [cleaned];
  }
  const paragraphs = cleaned.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
  if (paragraphs.length === 2 && paragraphs.every((p) => p.length <= 56 && !p.includes("\n"))) {
    return paragraphs;
  }
  return [cleaned];
}

function autoResizeSnsInput(el) {
  if (!el) return;
  el.style.height = "auto";
  const maxH = 112;
  const nextH = Math.min(maxH, Math.max(36, el.scrollHeight));
  el.style.height = `${nextH}px`;
  el.style.overflowY = el.scrollHeight > maxH ? "auto" : "hidden";
}

function closeSnsComposerPopovers() {
  snsSkillPickerState = null;
  isSnsModelPopoverOpen = false;
  snsQuoteAnnoDraft = null;
  const skillPop = document.getElementById("sns-skill-popover");
  const modelPop = document.getElementById("sns-model-popover");
  const annoPop = document.getElementById("sns-quote-anno-popover");
  const modelBtn = document.getElementById("btn-sns-model-switch");
  const skillBtn = document.getElementById("btn-sns-skill-trigger");
  if (skillPop) skillPop.classList.add("is-hidden");
  if (modelPop) modelPop.classList.add("is-hidden");
  if (annoPop) annoPop.classList.add("is-hidden");
  if (modelBtn) {
    modelBtn.classList.remove("is-open");
    modelBtn.setAttribute("aria-expanded", "false");
  }
  if (skillBtn) skillBtn.classList.remove("is-open");
}

function closeSnsOverlays() {
  isSnsSidebarOpen = false;
  isSnsMemoryOpen = false;
  if (isSnsSideChatOpen) {
    stopSnsSideChatStream();
    isSnsSideChatOpen = false;
    snsSideChatState.messages = [];
  }
  snsContactModalMode = null;
  snsEditingContactId = null;
  snsSwipedThreadId = null;
  closeSnsComposerPopovers();
}

function formatModelDisplay(modelId) {
  const raw = String(modelId || "").trim();
  const known = {
    "t3/default": { short: "默认", title: "项目默认", sub: "t3/default" },
    "t3/antigravity/gemini-helium": { short: "Helium", title: "Gemini Helium", sub: "antigravity" },
    "t3/antigravity/gemini-4-neon": { short: "Neon", title: "Gemini Neon", sub: "antigravity" },
    "t3/antigravity/gemini-4-hydrogen": { short: "Hydrogen", title: "Gemini Hydrogen", sub: "antigravity" },
    "t3/codex/gpt-6.2-sol": { short: "Sol", title: "GPT-6.2 Sol", sub: "codex" },
    "t3/claudeAgent/claude-sonnet-5-5": { short: "Sonnet", title: "Claude Sonnet 5.5", sub: "claudeAgent" }
  };
  if (known[raw]) return known[raw];
  if (!raw) return { short: "默认", title: "默认模型", sub: "" };
  const parts = raw.split("/").filter(Boolean);
  const last = parts[parts.length - 1] || raw;
  const short = last.replace(/^gemini-(?:4-)?/i, "").replace(/^claude-/i, "").slice(0, 10);
  const providerSub = parts.length >= 3 && parts[0] === "t3" ? parts[1] : (parts.length > 1 ? parts[0] : "");
  return { short: short || last.slice(0, 10), title: last, sub: providerSub || raw };
}

function getEffectiveActiveModelId() {
  const activeContact = getActiveContact();
  const activeProfile = getActiveAIProfile();
  const useT3 = !activeContact.isNavi || canUseT3Bridge();
  if (useT3) {
    const cm = String(activeContact.model || "").trim();
    if (activeContact.isNavi && (!cm || cm === "t3/default") && isT3ModelId(activeProfile?.model)) {
      return activeProfile.model;
    }
    return cm || activeProfile?.model || "t3/default";
  }
  return String(activeProfile?.model || "").trim();
}

function renderSnsModelTrigger() {
  const labelEl = document.getElementById("sns-model-trigger-label");
  const btn = document.getElementById("btn-sns-model-switch");
  const info = formatModelDisplay(getEffectiveActiveModelId());
  if (labelEl) labelEl.textContent = info.short;
  if (btn) {
    btn.classList.toggle("is-open", isSnsModelPopoverOpen);
    btn.setAttribute("aria-expanded", String(isSnsModelPopoverOpen));
    btn.title = `当前模型：${info.title}`;
  }
}

function renderSnsModelPopover() {
  const pop = document.getElementById("sns-model-popover");
  if (!pop) return;
  if (!isSnsModelPopoverOpen) {
    pop.classList.add("is-hidden");
    return;
  }
  const activeContact = getActiveContact();
  const activeProfile = getActiveAIProfile();
  const useT3 = !activeContact.isNavi || canUseT3Bridge();
  const currentId = getEffectiveActiveModelId();
  const candidates = useT3
    ? [...new Set([...(snsAvailableT3Models || DEFAULT_T3_MODEL_LIST), currentId].filter(Boolean))]
    : [...new Set([...(activeProfile?.cachedModels || []), currentId].filter(Boolean))];

  pop.innerHTML = `<div class="sns-popover-head">切换模型 · ${escapeHtml(activeContact.name)}</div>`;
  if (candidates.length === 0) {
    pop.innerHTML += `<div class="sns-threads-empty">请先在接口设置中检测可用模型</div>`;
  } else {
    for (const modelId of candidates) {
      const info = formatModelDisplay(modelId);
      const isCurrent = modelId === currentId;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `sns-popover-item${isCurrent ? " is-active" : ""}`;
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(isCurrent));
      btn.innerHTML = `
        <span class="sns-popover-row">
          <span class="sns-popover-name">${escapeHtml(info.title)}</span>
          ${isCurrent ? '<span class="sns-popover-tag">当前</span>' : ""}
        </span>
        <span class="sns-popover-desc">${escapeHtml(info.sub)}</span>
      `;
      btn.addEventListener("click", () => {
        selectSnsModelFromPopover(modelId);
      });
      pop.appendChild(btn);
    }
  }
  pop.classList.remove("is-hidden");
}

async function selectSnsModelFromPopover(modelId) {
  const activeContact = getActiveContact();
  const activeProfile = getActiveAIProfile();
  const useT3 = !activeContact.isNavi || canUseT3Bridge();
  const info = formatModelDisplay(modelId);
  closeSnsComposerPopovers();
  haptic("selection");

  if (useT3) {
    activeContact.model = modelId;
    saveSnsContactsCache();
    renderSnsModelTrigger();
    if (isSnsSidebarOpen) renderSnsThreadsDrawer();
    showToast("切换模型", info.short);
    if (canUseT3Bridge()) {
      const res = await aiClient.updateT3Contact(activeContact.id, { model: modelId });
      if (res?.ok && Array.isArray(res.data?.contacts)) {
        snsContacts = res.data.contacts;
        saveSnsContactsCache();
        renderSnsModelTrigger();
      }
    }
    return;
  }

  if (activeProfile) {
    await aiClient.saveProfile({ id: activeProfile.id, model: modelId, activate: true });
    renderSnsModelTrigger();
    showToast("切换模型", info.short);
  }
}

async function ensureSkillsLoadedForContact(contactId) {
  if (!contactId || !canUseT3Bridge()) return;
  const res = await aiClient.listT3Skills(contactId);
  if (res?.ok && Array.isArray(res.data?.skills)) {
    snsSkillsByContact[contactId] = res.data.skills;
    if (snsSkillPickerState && contactId === activeContactId) {
      const inputEl = document.getElementById("sns-input");
      if (inputEl) updateSkillPickerFromInput(inputEl);
    }
  }
}

function getSkillsForActiveContact() {
  const cached = snsSkillsByContact[activeContactId];
  if (Array.isArray(cached) && cached.length > 0) return cached;
  return FALLBACK_SNS_SKILLS;
}

function updateSkillPickerFromInput(inputEl) {
  const pop = document.getElementById("sns-skill-popover");
  if (!pop || !inputEl) return;
  const val = String(inputEl.value || "");
  const pos = typeof inputEl.selectionStart === "number" ? inputEl.selectionStart : val.length;
  const before = val.slice(0, pos);
  const match = before.match(/(?:^|\s)([/$])([a-zA-Z0-9_-]*)$/);
  if (!match) {
    snsSkillPickerState = null;
    pop.classList.add("is-hidden");
    return;
  }

  const trigger = match[1];
  const query = match[2] || "";
  const tokenStart = pos - query.length - 1;
  if (!snsSkillsByContact[activeContactId] && canUseT3Bridge()) {
    ensureSkillsLoadedForContact(activeContactId);
  }
  const qLower = query.toLowerCase();
  const filtered = getSkillsForActiveContact().filter((sk) => {
    if (!qLower) return true;
    return sk.name.toLowerCase().includes(qLower) || String(sk.description || "").toLowerCase().includes(qLower);
  });

  if (filtered.length === 0) {
    snsSkillPickerState = null;
    pop.classList.add("is-hidden");
    return;
  }

  if (isSnsModelPopoverOpen) {
    isSnsModelPopoverOpen = false;
    document.getElementById("sns-model-popover")?.classList.add("is-hidden");
    renderSnsModelTrigger();
  }

  const prevIdx = snsSkillPickerState?.selectedIdx || 0;
  snsSkillPickerState = {
    trigger,
    start: tokenStart,
    end: pos,
    query,
    items: filtered,
    selectedIdx: Math.min(prevIdx, filtered.length - 1)
  };
  renderSnsSkillPopover();
}

function renderSnsSkillPopover() {
  const pop = document.getElementById("sns-skill-popover");
  if (!pop || !snsSkillPickerState) {
    if (pop) pop.classList.add("is-hidden");
    return;
  }
  const { trigger, items, selectedIdx } = snsSkillPickerState;
  pop.innerHTML = `<div class="sns-popover-head">技能 · 点选插入（${escapeHtml(trigger)}）</div>`;
  items.forEach((sk, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `sns-popover-item${idx === selectedIdx ? " is-active" : ""}`;
    btn.setAttribute("role", "option");
    btn.setAttribute("aria-selected", String(idx === selectedIdx));
    btn.innerHTML = `
      <span class="sns-popover-row">
        <span class="sns-popover-name">${escapeHtml(`${trigger}${sk.name}`)}</span>
        ${sk.scope === "project" ? '<span class="sns-popover-tag">项目</span>' : ""}
      </span>
      ${sk.description ? `<span class="sns-popover-desc">${escapeHtml(sk.description)}</span>` : ""}
    `;
    btn.addEventListener("click", () => {
      applySelectedSkill(sk);
    });
    pop.appendChild(btn);
  });
  pop.classList.remove("is-hidden");
}

function applySelectedSkill(skill) {
  const inputEl = document.getElementById("sns-input");
  if (!inputEl || !snsSkillPickerState || !skill) return;
  const { trigger, start, end } = snsSkillPickerState;
  const val = String(inputEl.value || "");
  const insert = `${trigger}${skill.name} `;
  inputEl.value = val.slice(0, start) + insert + val.slice(end);
  const nextPos = start + insert.length;
  snsSkillPickerState = null;
  document.getElementById("sns-skill-popover")?.classList.add("is-hidden");
  autoResizeSnsInput(inputEl);
  inputEl.focus();
  try { inputEl.setSelectionRange(nextPos, nextPos); } catch {}
  haptic("selection");
}

function syncNativeSelectionState(active) {
  const next = Boolean(active);
  if (next === snsLastNativeSelectionActive) return;
  snsLastNativeSelectionActive = next;
  if (isNativeIOS()) {
    setNativeSnsSelectionState(next);
  }
}

function renderSnsSelectionPopover() {
  const pop = document.getElementById("sns-selection-popover");
  const active = Boolean(snsSelectionDraft?.text);
  syncNativeSelectionState(active);
  if (!pop) return;
  // On native iOS, P5SelectableWebView injects 「引用」 & 「侧聊提问」 directly into the system edit menu.
  if (!active || isNativeIOS() || !snsSelectionDraft?.rect) {
    pop.classList.add("is-hidden");
    return;
  }
  const r = snsSelectionDraft.rect;
  const vw = window.innerWidth || 390;
  const cx = Math.max(96, Math.min(vw - 96, r.left + r.width / 2));
  const topY = Math.max(66, r.top - 10);
  pop.style.left = `${Math.round(cx)}px`;
  pop.style.top = `${Math.round(topY)}px`;
  pop.classList.remove("is-hidden");
}

function captureCurrentSnsSelectionDraft() {
  const messagesHost = document.getElementById("sns-messages");
  try {
    const sel = window.getSelection?.();
    const selText = sel ? String(sel.toString() || "").replace(/\s+/g, " ").trim() : "";
    if (sel && !sel.isCollapsed && selText && messagesHost) {
      const anchorEl = sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
      const focusEl = sel.focusNode?.nodeType === 1 ? sel.focusNode : sel.focusNode?.parentElement;
      const insideBubble = (el) => Boolean(el && messagesHost.contains(el) && el.closest(".sns-bubble-ai, .sns-bubble-user"));
      if (insideBubble(anchorEl) || insideBubble(focusEl)) {
        const turnEl = (anchorEl || focusEl)?.closest?.(".sns-turn");
        const senderName = turnEl?.classList.contains("sns-turn-user") ? "我" : getActiveContact().name;
        let rect = null;
        if (sel.rangeCount > 0) {
          const r = sel.getRangeAt(0).getBoundingClientRect();
          if (r && (r.width > 0 || r.height > 0)) {
            rect = { left: r.left, top: r.top, width: r.width, height: r.height };
          }
        }
        return {
          senderName,
          text: selText.slice(0, 260),
          rect
        };
      }
    }
  } catch {}
  return null;
}

function inspectSnsTextSelection() {
  if (currentView !== "sns" || isSnsSidebarOpen || isSnsMemoryOpen || isSnsSideChatOpen || snsContactModalMode) {
    if (snsSelectionDraft || snsLastNativeSelectionActive) {
      snsSelectionDraft = null;
      renderSnsSelectionPopover();
    }
    return;
  }
  snsSelectionDraft = captureCurrentSnsSelectionDraft();
  renderSnsSelectionPopover();
}

function clearSnsTextSelection() {
  snsSelectionDraft = null;
  renderSnsSelectionPopover();
  try { window.getSelection?.()?.removeAllRanges?.(); } catch {}
}

function triggerSnsSelectionAction(action) {
  const draft = captureCurrentSnsSelectionDraft() || (snsSelectionDraft ? { ...snsSelectionDraft } : null);
  if (!draft?.text) return;
  clearSnsTextSelection();
  if (action === "sidechat") {
    openSnsSideChat({ senderName: draft.senderName, text: draft.text });
    return;
  }
  addSnsPendingQuote({
    senderName: draft.senderName,
    rawText: draft.text,
    focusInput: false
  });
}

function stopSnsSideChatStream() {
  if (snsSideChatState.streamCancel) {
    try { snsSideChatState.streamCancel(); } catch {}
    snsSideChatState.streamCancel = null;
  }
  snsSideChatState.busy = false;
}

function openSnsSideChat({ senderName = "", text = "" } = {}) {
  const cleaned = String(text || "").replace(/\s+/g, " ").trim().slice(0, 280);
  if (!cleaned) return;
  stopSnsSideChatStream();
  isSnsSidebarOpen = false;
  isSnsMemoryOpen = false;
  snsContactModalMode = null;
  closeSnsComposerPopovers();
  snsSideChatState = {
    quoteSender: senderName || getActiveContact().name,
    quoteText: cleaned,
    messages: [],
    busy: false,
    streamCancel: null
  };
  isSnsSideChatOpen = true;
  haptic("selection");
  renderSns(false);
  renderSnsSideChat(true);
  setTimeout(() => {
    document.getElementById("sns-sidechat-input")?.focus();
  }, 180);
}

function closeSnsSideChat() {
  stopSnsSideChatStream();
  isSnsSideChatOpen = false;
  snsSideChatState.messages = [];
  renderSns(false);
}

function renderSnsSideChat(scrollToBottom = false) {
  const sheet = document.getElementById("sns-sidechat-sheet");
  const quoteEl = document.getElementById("sns-sidechat-quote-text");
  const list = document.getElementById("sns-sidechat-messages");
  const sendBtn = document.getElementById("btn-sns-sidechat-send");
  if (!sheet || !list) return;

  sheet.classList.toggle("is-open", isSnsSideChatOpen);
  sheet.setAttribute("aria-hidden", String(!isSnsSideChatOpen));
  if (!isSnsSideChatOpen) return;

  if (quoteEl) quoteEl.textContent = snsSideChatState.quoteText || "";
  if (sendBtn) {
    sendBtn.classList.toggle("is-stop", snsSideChatState.busy);
    sendBtn.setAttribute("aria-label", snsSideChatState.busy ? "停止" : "发送");
  }

  list.innerHTML = "";
  if (snsSideChatState.messages.length === 0) {
    list.innerHTML = `<div class="sns-sidechat-empty">针对上面这段选中内容随时追问，关掉后不污染主对话</div>`;
    return;
  }

  for (const msg of snsSideChatState.messages) {
    const row = document.createElement("div");
    row.className = `sns-sidechat-row ${msg.role === "user" ? "is-user" : "is-ai"}`;
    const bubble = document.createElement("div");
    bubble.className = `sns-sidechat-bubble${msg.isThinking ? " is-thinking" : ""}${msg.isError ? " is-error" : ""}`;
    if (msg.role === "user" || msg.isError) {
      bubble.textContent = msg.content || "";
    } else if (msg.isThinking && !msg.content) {
      bubble.textContent = "思考中…";
    } else {
      bubble.innerHTML = renderSafeMarkdown(msg.content || "");
    }
    row.appendChild(bubble);
    list.appendChild(row);
  }

  if (scrollToBottom) {
    requestAnimationFrame(() => {
      list.scrollTop = list.scrollHeight;
    });
  }
}

async function sendSnsSideChatMessage(rawText) {
  const question = String(rawText || "").trim();
  if (!question || snsSideChatState.busy) return;

  const activeProfile = getActiveAIProfile();
  if (!activeProfile?.hasApiKey) {
    showToast("请先在接口设置里连接 AI");
    return;
  }

  snsSideChatState.messages.push({ role: "user", content: question });
  const assistantMsg = { role: "assistant", content: "", isThinking: true, isError: false };
  snsSideChatState.messages.push(assistantMsg);
  snsSideChatState.busy = true;
  renderSnsSideChat(true);

  const activeThread = getActiveSnsThread();
  const recentMain = (activeThread?.messages || [])
    .filter((m) => !m.isError && String(m.content || "").trim())
    .slice(-4)
    .map((m) => `${m.role === "user" ? "用户" : getActiveContact().name}：${String(m.content).slice(0, 260)}`)
    .join("\n");

  const systemPrompt = [
    "你正在一个临时侧聊浮层里帮用户快速解答针对选中片段的追问。",
    "请直接、简洁、用简体中文回答，禁止使用任何 emoji，不要输出 <proposals> 或 <memory> 标签。",
    `用户选中的片段（来自 ${snsSideChatState.quoteSender || "对话"}）：\n「${snsSideChatState.quoteText}」`,
    recentMain ? `主对话最近上下文参考：\n${recentMain}` : ""
  ].filter(Boolean).join("\n\n");

  const apiMessages = snsSideChatState.messages
    .filter((m) => m !== assistantMsg && !m.isError && String(m.content || "").trim())
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content }));

  const effectiveModel = getEffectiveActiveModelId();
  const handle = aiClient.chatStream({
    systemPrompt,
    messages: apiMessages,
    model: effectiveModel || undefined,
    contactId: activeContactId,
    ephemeral: true,
    onDelta: (contentDelta) => {
      if (!isSnsSideChatOpen || !contentDelta) return;
      assistantMsg.isThinking = false;
      assistantMsg.content += contentDelta;
      renderSnsSideChat(true);
    }
  });
  snsSideChatState.streamCancel = handle.cancel;

  const res = await handle.promise;
  snsSideChatState.streamCancel = null;
  snsSideChatState.busy = false;
  if (!isSnsSideChatOpen) return;

  if (!res?.ok) {
    assistantMsg.isThinking = false;
    if (res?.cancelled && assistantMsg.content.trim()) {
      renderSnsSideChat(false);
      return;
    }
    assistantMsg.isError = true;
    assistantMsg.content = res?.cancelled ? "已停止生成" : (res?.error || "暂时没收到回复");
    renderSnsSideChat(true);
    return;
  }

  assistantMsg.isThinking = false;
  const finalReply = stripHiddenTagsForStream(res.reply || assistantMsg.content || "").trim();
  assistantMsg.content = finalReply || "（空回复）";
  haptic("light");
  renderSnsSideChat(true);
}

function openSnsQuoteAnnoPopover(draft) {
  closeSnsComposerPopovers();
  snsQuoteAnnoDraft = draft;
  const pop = document.getElementById("sns-quote-anno-popover");
  const preview = document.getElementById("sns-anno-quote-preview");
  const input = document.getElementById("sns-anno-input");
  const removeBtn = document.getElementById("btn-sns-anno-remove");
  if (!pop || !input) return;
  if (preview) preview.textContent = `❞ ${draft.text}`;
  input.value = draft.comment || "";
  if (removeBtn) removeBtn.classList.toggle("is-hidden", draft.mode !== "edit");
  pop.classList.remove("is-hidden");
  setTimeout(() => {
    input.focus();
    try { input.setSelectionRange(input.value.length, input.value.length); } catch {}
  }, 40);
}

function closeSnsQuoteAnnoPopover() {
  snsQuoteAnnoDraft = null;
  document.getElementById("sns-quote-anno-popover")?.classList.add("is-hidden");
}

function commitSnsQuoteAnnotation({ sendNow = false } = {}) {
  const draft = snsQuoteAnnoDraft;
  const input = document.getElementById("sns-anno-input");
  if (!draft) return;
  const comment = String(input?.value || "").replace(/\s+/g, " ").trim().slice(0, 260);
  if (draft.mode === "edit" && draft.quoteId) {
    const existing = snsPendingQuotes.find((q) => q.id === draft.quoteId);
    if (existing) existing.comment = comment;
  } else {
    if (snsPendingQuotes.length >= 8) {
      showToast("单次最多引用 8 处");
      closeSnsQuoteAnnoPopover();
      return;
    }
    snsPendingQuotes.push({
      id: `qt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      msgId: draft.msgId || "",
      role: draft.role || "assistant",
      senderName: draft.senderName || getActiveContact().name,
      text: draft.text,
      comment
    });
  }
  closeSnsQuoteAnnoPopover();
  renderSnsQuoteStack();
  haptic("selection");
  if (sendNow) {
    const mainInput = document.getElementById("sns-input");
    const mainVal = mainInput?.value.trim() || "";
    if (mainInput) {
      mainInput.value = "";
      autoResizeSnsInput(mainInput);
    }
    sendSnsMessage(mainVal);
  }
}

function removeSnsEditingQuote() {
  const qid = snsQuoteAnnoDraft?.quoteId;
  if (qid) {
    snsPendingQuotes = snsPendingQuotes.filter((item) => item.id !== qid);
  }
  closeSnsQuoteAnnoPopover();
  renderSnsQuoteStack();
  haptic("light");
}

function renderSnsQuoteStack() {
  const stack = document.getElementById("sns-quote-stack");
  if (!stack) return;
  if (!Array.isArray(snsPendingQuotes) || snsPendingQuotes.length === 0) {
    stack.innerHTML = "";
    stack.classList.add("is-hidden");
    return;
  }
  stack.innerHTML = "";
  snsPendingQuotes.forEach((q) => {
    const hasNote = Boolean(String(q.comment || "").trim());
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = `sns-q-token${hasNote ? " has-note" : ""}`;
    chip.title = hasNote ? `${q.text}\n批注：${q.comment}` : q.text;
    chip.innerHTML = `
      <span class="sns-q-token-mark" aria-hidden="true">❞</span>
      <span class="sns-q-token-txt">${escapeHtml(q.text)}${hasNote ? " · 已批注" : ""}</span>
      <span class="sns-q-token-edit" aria-hidden="true">✎</span>
    `;
    chip.addEventListener("click", () => {
      haptic("selection");
      openSnsQuoteAnnoPopover({
        mode: "edit",
        quoteId: q.id,
        msgId: q.msgId,
        role: q.role,
        senderName: q.senderName,
        text: q.text,
        comment: q.comment || ""
      });
    });
    stack.appendChild(chip);
  });
  stack.classList.remove("is-hidden");
}

function addSnsPendingQuote({ msgId = "", role = "assistant", senderName = "", rawText = "", bubbleEl = null }) {
  let picked = "";
  try {
    const sel = window.getSelection?.();
    const selStr = sel ? String(sel.toString() || "").trim() : "";
    if (selStr && (!bubbleEl || (sel.anchorNode && bubbleEl.contains(sel.anchorNode)))) {
      picked = selStr;
    }
  } catch {}
  const cleaned = String(picked || rawText || "")
    .replace(/\[([^\]\n]+)\]\((?:file:\/\/|\/|https?:\/\/)[^)\s]+\)/g, "$1")
    .replace(/[`*_#]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 260);
  if (!cleaned) return;
  if (snsPendingQuotes.length >= 8) {
    showToast("单次最多引用 8 处");
    return;
  }
  haptic("selection");
  openSnsQuoteAnnoPopover({
    mode: "add",
    quoteId: null,
    msgId: msgId || "",
    role: role || "assistant",
    senderName: senderName || getActiveContact().name,
    text: cleaned,
    comment: ""
  });
}

function formatQuotedOutgoingMessage(userText, quotes) {
  const list = Array.isArray(quotes) ? quotes.filter((q) => q?.text) : [];
  if (list.length === 0) return userText;
  const blocks = list.map((q, idx) => {
    const safeQuote = String(q.text).replace(/\r?\n/g, " ").trim().slice(0, 260);
    const safeComment = String(q.comment || "").replace(/\r?\n/g, " ").trim();
    const head = `> [引用 ${idx + 1} · ${q.senderName || "对话"}]：${safeQuote}`;
    return safeComment ? `${head}\n> 评论：${safeComment}` : head;
  });
  const tail = String(userText || "").trim();
  return tail ? `${blocks.join("\n")}\n\n${tail}` : blocks.join("\n");
}

function parseQuotedUserMessage(rawText) {
  const src = String(rawText || "");
  // Format 1: multi-quote `> [引用 1 · Name]：text` (+ optional `> 评论：...`)
  if (/^>\s*\[引用\s+\d+/.test(src)) {
    const lines = src.split("\n");
    const quotes = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const qm = line.match(/^>\s*\[引用\s+\d+\s*[·•]\s*([^\]：:]+)\][：:]\s*(.+)$/);
      if (qm) {
        quotes.push({ senderName: qm[1].trim(), text: qm[2].trim(), comment: "" });
        i += 1;
        continue;
      }
      const cm = line.match(/^>\s*评论[：:]\s*(.+)$/);
      if (cm && quotes.length > 0) {
        quotes[quotes.length - 1].comment = cm[1].trim();
        i += 1;
        continue;
      }
      if (!line.trim()) {
        i += 1;
        break;
      }
      break;
    }
    if (quotes.length > 0) {
      const rest = lines.slice(i).join("\n").trim();
      return { content: rest, quotes };
    }
  }
  // Format 2: legacy single-quote `> 引用 Name：\n> text\n\nbody`
  const m = src.match(/^>\s*引用\s+([^\n：:]+)[：:]\s*\n((?:>\s?.*\n?)+)\n+([\s\S]+)$/);
  if (!m) return { content: src, quotes: [] };
  const senderName = m[1].trim();
  const quoteText = m[2]
    .split("\n")
    .map((line) => line.replace(/^>\s?/, "").trim())
    .filter(Boolean)
    .join(" ")
    .trim();
  const content = m[3].trim();
  if (!quoteText || !content) return { content: src, quotes: [] };
  return { content, quotes: [{ senderName, text: quoteText, comment: "" }] };
}

function toggleSnsSkillPickerFromButton() {
  const pop = document.getElementById("sns-skill-popover");
  const inputEl = document.getElementById("sns-input");
  const skillBtn = document.getElementById("btn-sns-skill-trigger");
  if (!pop || !inputEl) return;
  if (snsSkillPickerState) {
    closeSnsComposerPopovers();
    haptic("light");
    return;
  }
  closeSnsComposerPopovers();
  if (!snsSkillsByContact[activeContactId] && canUseT3Bridge()) {
    ensureSkillsLoadedForContact(activeContactId);
  }
  const val = String(inputEl.value || "");
  const pos = typeof inputEl.selectionStart === "number" ? inputEl.selectionStart : val.length;
  const items = getSkillsForActiveContact();
  if (!items.length) return;
  snsSkillPickerState = {
    trigger: "/",
    start: pos,
    end: pos,
    query: "",
    items,
    selectedIdx: 0
  };
  if (skillBtn) skillBtn.classList.add("is-open");
  renderSnsSkillPopover();
  haptic("selection");
}

function initSnsSwipeGestures() {
  const viewSns = document.getElementById("view-sns");
  const sidebar = document.getElementById("sns-sidebar");
  const memDrawer = document.getElementById("sns-memory-drawer");
  const modal = document.getElementById("sns-contact-modal");
  const sideChat = document.getElementById("sns-sidechat-sheet");
  const backdrop = document.getElementById("sns-backdrop");
  if (!viewSns || !sidebar) return;

  let g = null;

  const resetStyles = () => {
    sidebar.classList.remove("is-dragging");
    sidebar.style.transform = "";
    if (memDrawer) {
      memDrawer.classList.remove("is-dragging");
      memDrawer.style.transform = "";
    }
    if (modal) {
      modal.classList.remove("is-dragging");
      modal.style.transform = "";
    }
    if (sideChat) {
      sideChat.classList.remove("is-dragging");
      sideChat.style.transform = "";
    }
    if (backdrop) {
      backdrop.classList.remove("is-dragging");
      backdrop.style.opacity = "";
    }
  };

  viewSns.addEventListener("touchstart", (ev) => {
    if (currentView !== "sns" || ev.touches.length !== 1) return;
    const target = ev.target;
    if (target.closest("input, textarea, select, .sns-composer-popover, .md-code-block")) return;
    const t = ev.touches[0];
    const rect = viewSns.getBoundingClientRect();
    const x0 = t.clientX;
    const y0 = t.clientY;
    let candidate = null;
    if (isSnsSideChatOpen) {
      if (target.closest(".sns-sidechat-head")) candidate = "close-sidechat";
    } else if (snsContactModalMode) {
      if (target.closest(".sns-modal-head")) candidate = "close-modal";
    } else if (isSnsSidebarOpen) {
      // Decouple gestures: touching a thread row belongs to row-level swipe-left-to-delete.
      // Closing the sidebar works from the backdrop, left avatar rail, header, or empty list area.
      if (!target.closest(".sns-swipe-row")) {
        candidate = "close-sidebar";
      }
    } else if (isSnsMemoryOpen) {
      candidate = "close-memory";
    } else {
      candidate = "open-drawer";
    }
    if (!candidate) return;
    g = {
      candidate,
      mode: null,
      x0,
      y0,
      t0: Date.now(),
      lastX: x0,
      lastY: y0,
      viewW: rect.width || window.innerWidth || 390,
      viewRight: rect.right,
      sidebarW: sidebar.offsetWidth || 310,
      memW: memDrawer?.offsetWidth || 300,
      modalH: modal?.offsetHeight || 520,
      sideChatH: sideChat?.offsetHeight || 520,
      progress: 0
    };
  }, { passive: true });

  viewSns.addEventListener("touchmove", (ev) => {
    if (!g || ev.touches.length !== 1) return;
    const t = ev.touches[0];
    const dx = t.clientX - g.x0;
    const dy = t.clientY - g.y0;
    g.lastX = t.clientX;
    g.lastY = t.clientY;

    if (!g.mode) {
      if (Math.hypot(dx, dy) < 12) return;
      if (g.candidate === "close-modal" || g.candidate === "close-sidechat") {
        if (dy <= 0 || Math.abs(dx) >= Math.abs(dy)) { g = null; return; }
        g.mode = g.candidate;
      } else {
        if (Math.abs(dy) >= Math.abs(dx) * 0.9) { g = null; return; }
        if (g.candidate === "open-drawer") {
          const hasSel = Boolean(window.getSelection?.()?.toString().trim());
          if (hasSel) { g = null; return; }
          if (dx > 0) {
            g.mode = "open-sidebar";
          } else if (dx < 0 && getActiveContact().isNavi && g.x0 >= g.viewRight - 42) {
            g.mode = "open-memory";
          } else {
            g = null;
            return;
          }
        } else if (g.candidate === "close-sidebar") {
          if (dx >= 0) { g = null; return; }
          g.mode = "close-sidebar";
        } else if (g.candidate === "close-memory") {
          if (dx <= 0) { g = null; return; }
          g.mode = "close-memory";
        }
      }
      document.getElementById("sns-input")?.blur();
      document.getElementById("sns-sidechat-input")?.blur();
      closeSnsComposerPopovers();
      if (backdrop) {
        backdrop.classList.remove("is-hidden");
        backdrop.classList.add("is-dragging");
      }
      if (g.mode === "open-sidebar" || g.mode === "close-sidebar") sidebar.classList.add("is-dragging");
      if ((g.mode === "open-memory" || g.mode === "close-memory") && memDrawer) memDrawer.classList.add("is-dragging");
      if (g.mode === "close-modal" && modal) modal.classList.add("is-dragging");
      if (g.mode === "close-sidechat" && sideChat) sideChat.classList.add("is-dragging");
    }

    ev.preventDefault();
    if (g.mode === "open-sidebar") {
      const p = Math.max(0, Math.min(1, dx / g.sidebarW));
      g.progress = p;
      sidebar.style.transform = `translateX(${-g.sidebarW * (1 - p)}px)`;
      if (backdrop) backdrop.style.opacity = String(p);
    } else if (g.mode === "close-sidebar") {
      const p = Math.max(0, Math.min(1, -dx / g.sidebarW));
      g.progress = p;
      sidebar.style.transform = `translateX(${-g.sidebarW * p}px)`;
      if (backdrop) backdrop.style.opacity = String(1 - p);
    } else if (g.mode === "open-memory" && memDrawer) {
      const p = Math.max(0, Math.min(1, -dx / g.memW));
      g.progress = p;
      memDrawer.style.transform = `translateX(${g.memW * (1 - p)}px)`;
      if (backdrop) backdrop.style.opacity = String(p);
    } else if (g.mode === "close-memory" && memDrawer) {
      const p = Math.max(0, Math.min(1, dx / g.memW));
      g.progress = p;
      memDrawer.style.transform = `translateX(${g.memW * p}px)`;
      if (backdrop) backdrop.style.opacity = String(1 - p);
    } else if (g.mode === "close-modal" && modal) {
      const p = Math.max(0, Math.min(1, dy / Math.max(220, g.modalH * 0.6)));
      g.progress = p;
      modal.style.transform = `translateY(${Math.max(0, dy)}px)`;
      if (backdrop) backdrop.style.opacity = String(1 - p);
    } else if (g.mode === "close-sidechat" && sideChat) {
      const p = Math.max(0, Math.min(1, dy / Math.max(220, g.sideChatH * 0.55)));
      g.progress = p;
      sideChat.style.transform = `translateY(${Math.max(0, dy)}px)`;
      if (backdrop) backdrop.style.opacity = String(1 - p);
    }
  }, { passive: false });

  const finishGesture = () => {
    if (!g) return;
    const state = g;
    g = null;
    if (!state.mode) return;
    const dt = Math.max(1, Date.now() - state.t0);
    const dist = (state.mode === "close-modal" || state.mode === "close-sidechat")
      ? (state.lastY - state.y0)
      : Math.abs(state.lastX - state.x0);
    const velocity = dist / dt;
    const shouldCommit = state.progress > 0.28 || (velocity > 0.35 && state.progress > 0.08);
    resetStyles();
    if (!shouldCommit) {
      renderSns(false);
      return;
    }
    if (state.mode === "open-sidebar") {
      haptic("selection");
      openSnsSidebar(true);
    } else if (state.mode === "open-memory") {
      haptic("selection");
      openSnsMemoryDrawer(true);
    } else {
      haptic("light");
      closeSnsOverlays();
      renderSns(false);
    }
  };

  viewSns.addEventListener("touchend", finishGesture, { passive: true });
  viewSns.addEventListener("touchcancel", () => {
    if (!g) return;
    g = null;
    resetStyles();
    renderSns(false);
  }, { passive: true });
}

function openSnsSidebar(forceState) {
  isSnsMemoryOpen = false;
  snsContactModalMode = null;
  snsSwipedThreadId = null;
  isSnsSidebarOpen = typeof forceState === "boolean" ? forceState : !isSnsSidebarOpen;
  if (isSnsSidebarOpen) {
    const initialContactId = activeContactId;
    refreshRemoteThreadsForContact(initialContactId);
    syncSnsContactsFromBridge().then(() => {
      if (isSnsSidebarOpen && activeContactId !== initialContactId) {
        refreshRemoteThreadsForContact(activeContactId);
      }
    });
  }
  renderSns();
}

function openSnsMemoryDrawer(forceState) {
  isSnsSidebarOpen = false;
  snsContactModalMode = null;
  isSnsMemoryOpen = typeof forceState === "boolean" ? forceState : !isSnsMemoryOpen;
  renderSns();
}

function shortProjectLabel(projectPath) {
  const clean = String(projectPath || "").trim();
  if (!clean) return "";
  const parts = clean.split("/").filter(Boolean);
  return parts[parts.length - 1] || clean;
}

function stripBridgePromptPrefix(text) {
  let cleaned = String(text || "")
    .replace(/^<SYSTEM>[\s\S]*?<\/SYSTEM>\s*/, "")
    .replace(/^\[此刻(?:状态)?\][^\n]*\n\n/, "")
    .trim();
  const convMatch = cleaned.match(/^<CONVERSATION>\s*([\s\S]*?)\s*<\/CONVERSATION>(?:\s*(?:回复最新 \[User\] 消息：|Reply to the latest \[User\] message:))?\s*$/);
  if (convMatch) {
    const body = convMatch[1];
    const parts = body.split(/\n\n(?=\[(?:User|Assistant)\]:\s)/);
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const m = parts[i].match(/^\[User\]:\s*([\s\S]+)$/);
      if (m) {
        cleaned = m[1].trim();
        break;
      }
    }
  }
  return cleaned;
}

function convertRemoteMessagesToBubbles(remoteMessages, isNavi) {
  const out = [];
  let lastAiRunId = null;
  for (let i = 0; i < (remoteMessages || []).length; i += 1) {
    const m = remoteMessages[i];
    if (!m || typeof m.text !== "string") continue;
    const raw = m.text.trim();
    if (!raw) continue;
    if (m.role === "user") {
      lastAiRunId = null;
      const stripped = isNavi ? stripBridgePromptPrefix(raw) : raw;
      const qParsed = parseQuotedUserMessage(stripped);
      out.push({
        id: `rm-u-${m.runId || i}-${i}`,
        role: "user",
        runId: m.runId || null,
        content: qParsed.content,
        ...(qParsed.quotes?.length ? { quotes: qParsed.quotes } : {}),
        time: ""
      });
    } else if (m.role === "assistant") {
      const parsed = isNavi ? parseStructuredAssistantText(raw) : { reply: raw, proposals: [], memoryOps: [] };
      if (m.runId && m.runId === lastAiRunId && out.length > 0 && out[out.length - 1].role === "assistant") {
        out[out.length - 1].content += `\n\n${parsed.reply}`;
        if (parsed.proposals?.length) {
          out[out.length - 1].proposals = [...(out[out.length - 1].proposals || []), ...parsed.proposals];
        }
        if (parsed.memoryOps?.length) {
          out[out.length - 1].memoryOps = [...(out[out.length - 1].memoryOps || []), ...parsed.memoryOps];
        }
      } else {
        lastAiRunId = m.runId || null;
        out.push({
          id: `rm-a-${m.runId || i}-${i}`,
          role: "assistant",
          runId: m.runId || null,
          content: parsed.reply,
          proposals: parsed.proposals || [],
          memoryOps: parsed.memoryOps || [],
          time: ""
        });
      }
    }
  }
  return out;
}

function formatElapsedMMSS(startedAt) {
  const sec = Math.max(0, Math.floor((Date.now() - (Number(startedAt) || Date.now())) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function snsMessagesDigest(list) {
  return (list || [])
    .map((m) => `${m.role}:${m.runId || ""}:${(m.content || "").length}:${(m.content || "").slice(-24)}`)
    .join("|");
}

function mergeRemoteBubblesWithLocal(existingThread, remoteBubbles, keepOptimisticUser) {
  const prevList = Array.isArray(existingThread?.messages) ? existingThread.messages : [];
  const acceptedProposalIds = new Set();
  const prevByRun = new Map();
  for (const pm of prevList) {
    if (pm?.runId && pm.role === "assistant") prevByRun.set(pm.runId, pm);
    for (const p of (pm?.proposals || [])) {
      if (p?.accepted && p.id) acceptedProposalIds.add(p.id);
    }
  }

  const merged = (remoteBubbles || []).map((b) => {
    const copy = { ...b };
    if (Array.isArray(copy.proposals) && copy.proposals.length > 0) {
      copy.proposals = copy.proposals.map((p) => (
        acceptedProposalIds.has(p.id) ? { ...p, accepted: true } : p
      ));
    }
    const prev = copy.runId ? prevByRun.get(copy.runId) : null;
    if (prev) {
      if (prev.memoryEvents?.length && !copy.memoryEvents?.length) copy.memoryEvents = prev.memoryEvents;
      if (prev.visual && !copy.visual) copy.visual = prev.visual;
      if (prev.time && !copy.time) copy.time = prev.time;
    }
    return copy;
  });

  const pending = existingThread?.pendingRun;
  if (keepOptimisticUser && (pending?.pendingUserText || pending?.pendingUserQuotes?.length)) {
    const targetText = String(pending.pendingUserText || "").trim();
    const recentTail = merged.slice(-4);
    const alreadyPresent = recentTail.some(
      (m) => m.role === "user" && String(m.content || "").trim() === targetText
    );
    if (!alreadyPresent) {
      merged.push({
        id: pending.pendingUserMsgId || `u-opt-${pending.startedAt || Date.now()}`,
        role: "user",
        content: targetText,
        ...(pending.pendingUserQuotes?.length ? { quotes: pending.pendingUserQuotes } : {}),
        time: pending.userTime || ""
      });
    }
  }
  return merged;
}

function stopT3RunPolling() {
  if (snsPollTimer) {
    clearTimeout(snsPollTimer);
    snsPollTimer = null;
  }
  if (snsRunClockTimer) {
    clearInterval(snsRunClockTimer);
    snsRunClockTimer = null;
  }
}

function updateAsyncRunClockDom() {
  const el = document.querySelector('[data-async-run-label="1"]');
  if (!el) return;
  const activeThread = getActiveSnsThread();
  const pr = activeThread?.pendingRun;
  if (!pr || pr.status !== "running") return;
  el.textContent = `执行中 · ${formatElapsedMMSS(pr.startedAt)}`;
}

function ensureT3RunPolling(delayMs = 2400) {
  if (currentView !== "sns" || document.visibilityState !== "visible" || !canUseT3Bridge()) {
    stopT3RunPolling();
    return;
  }
  const activeThread = getActiveSnsThread();
  const needsPoll = Boolean(
    activeThread?.t3ThreadId &&
    (activeThread.pendingRun || activeThread.remoteStatus === "running")
  );
  if (!needsPoll) {
    stopT3RunPolling();
    return;
  }
  if (!snsRunClockTimer) {
    snsRunClockTimer = setInterval(updateAsyncRunClockDom, 1000);
  }
  if (!snsPollTimer && !snsPollInFlight) {
    snsPollTimer = setTimeout(() => {
      snsPollTimer = null;
      pollActiveT3Run();
    }, delayMs);
  }
}

async function pollActiveT3Run({ immediate = false } = {}) {
  if (snsPollInFlight) return;
  if (!canUseT3Bridge()) {
    stopT3RunPolling();
    return;
  }
  const targetThread = getActiveSnsThread();
  const targetContact = getActiveContact();
  if (!targetThread?.t3ThreadId || !(targetThread.pendingRun || targetThread.remoteStatus === "running")) {
    stopT3RunPolling();
    return;
  }
  if (immediate && snsPollTimer) {
    clearTimeout(snsPollTimer);
    snsPollTimer = null;
  }

  snsPollInFlight = true;
  let res;
  try {
    res = await aiClient.getT3Thread(targetContact.id, targetThread.t3ThreadId, 40);
  } finally {
    snsPollInFlight = false;
  }

  if (!res?.ok) {
    // Transient network drop (e.g. phone waking from lock): never fail the long run; retry quietly.
    ensureT3RunPolling(3500);
    return;
  }

  const stillExists = snsThreadStore.threads.some((t) => t.id === targetThread.id);
  if (!stillExists) {
    ensureT3RunPolling();
    return;
  }

  const rt = res.data?.thread || null;
  const status = String(rt?.status || "").toLowerCase();
  const isWaiting = Boolean(rt?.waitingForInput || Number(rt?.pendingRequestCount || 0) > 0);
  const pending = targetThread.pendingRun || null;
  const runId = pending?.runId || rt?.activeRunId || null;
  const rawBubbles = convertRemoteMessagesToBubbles(res.data?.messages || [], Boolean(targetContact.isNavi));

  if (pending && runId && (rt?.activeRunId === runId || rt?.latestRunId === runId || rawBubbles.some((b) => b.runId === runId))) {
    pending.sawRun = true;
  }
  const isRunningNow = status === "running" || status === "starting" || status === "queued" || status === "pending" || Boolean(rt?.activeRunId);
  const elapsedMs = pending ? Date.now() - (Number(pending.startedAt) || 0) : 999999;
  const isTerminal = !isRunningNow && !isWaiting && (
    !pending ||
    pending.sawRun ||
    elapsedMs > 6000 ||
    status === "failed" ||
    status === "error"
  );

  const nextMessages = mergeRemoteBubblesWithLocal(targetThread, rawBubbles, !isTerminal);
  const prevDigest = snsMessagesDigest(targetThread.messages || []);
  const nextDigest = snsMessagesDigest(nextMessages);
  const msgChanged = prevDigest !== nextDigest;
  if (nextMessages.length > 0 || !(targetThread.messages?.length)) {
    targetThread.messages = nextMessages;
  }
  if (rt?.title) targetThread.title = rt.title;

  const isViewing = snsThreadStore.activeThreadId === targetThread.id && currentView === "sns";

  if (isWaiting) {
    const prevStatus = targetThread.pendingRun?.status;
    targetThread.pendingRun = {
      ...(targetThread.pendingRun || {}),
      runId,
      startedAt: targetThread.pendingRun?.startedAt || Date.now(),
      status: "waiting",
      waitingForInput: true,
      sawRun: true
    };
    targetThread.remoteStatus = "waiting";
    saveSnsThreads(snsThreadStore);
    if (isViewing && (msgChanged || prevStatus !== "waiting")) {
      haptic("light");
      renderSns(true);
    }
    ensureT3RunPolling(4000);
    return;
  }

  if (!isTerminal) {
    const prevStatus = targetThread.pendingRun?.status;
    targetThread.pendingRun = {
      ...(targetThread.pendingRun || {}),
      runId,
      startedAt: targetThread.pendingRun?.startedAt || Date.now(),
      status: "running",
      waitingForInput: false
    };
    targetThread.remoteStatus = "running";
    if (msgChanged || prevStatus !== "running") {
      saveSnsThreads(snsThreadStore);
      if (isViewing) renderSns(msgChanged);
    }
    ensureT3RunPolling(2400);
    return;
  }

  // Terminal: run finished! Apply Navi memoryOps / reviewVisual once per runId.
  const completedRunId = runId || rt?.latestRunId || null;
  if (targetContact.isNavi && completedRunId) {
    if (!Array.isArray(targetThread.appliedRunIds)) targetThread.appliedRunIds = [];
    if (!targetThread.appliedRunIds.includes(completedRunId)) {
      let targetAi = null;
      for (let i = targetThread.messages.length - 1; i >= 0; i -= 1) {
        const m = targetThread.messages[i];
        if (m.role === "assistant" && (!m.runId || m.runId === completedRunId)) {
          targetAi = m;
          break;
        }
      }
      if (targetAi) {
        if (Array.isArray(targetAi.memoryOps) && targetAi.memoryOps.length > 0) {
          const { nextMemories, applied } = applyMemoryOps(getNaviMemories(), targetAi.memoryOps, getBeijingNow().dateKey);
          if (applied.length > 0) {
            appState.naviMemories = nextMemories;
            targetAi.memoryEvents = applied;
            saveState();
          }
        }
        delete targetAi.memoryOps;
        if (pending?.reviewVisual && !targetAi.visual) {
          targetAi.visual = buildReviewVisualPayload();
        }
        if (!targetAi.time) targetAi.time = formatBeijingHHMM(getBeijingNow());
      }
      targetThread.appliedRunIds.push(completedRunId);
      if (targetThread.appliedRunIds.length > 20) {
        targetThread.appliedRunIds = targetThread.appliedRunIds.slice(-20);
      }
    }
  } else {
    for (const m of targetThread.messages) {
      if (m.memoryOps) delete m.memoryOps;
    }
  }

  const hasRunReply = completedRunId
    ? targetThread.messages.some((m) => m.role === "assistant" && m.runId === completedRunId)
    : false;
  if ((status === "failed" || status === "error") && res.data?.error && !hasRunReply) {
    targetThread.messages.push({
      id: `e-${Date.now().toString(36)}`,
      role: "assistant",
      content: String(res.data.error),
      proposals: [],
      isError: true,
      time: formatBeijingHHMM(getBeijingNow())
    });
  }

  targetThread.pendingRun = null;
  targetThread.remoteStatus = status || "idle";
  targetThread.digest = deriveThreadDigest(targetThread);
  persistSnsThread(targetThread);
  stopT3RunPolling();
  haptic("medium");
  if (isViewing) renderSns(true);
  refreshRemoteThreadsForContact(targetContact.id);
}

function buildAsyncRunElement(activeThread) {
  const pr = activeThread.pendingRun || {};
  const contact = getActiveContact();
  const turn = document.createElement("article");
  turn.className = "sns-turn sns-turn-ai";
  turn.dataset.asyncRun = "1";

  const showAvatar = activeThread.messages?.[activeThread.messages.length - 1]?.role !== "assistant";
  const row = document.createElement("div");
  row.className = `sns-row-ai${showAvatar ? " has-tail" : ""}`;

  const avatarSlot = document.createElement("div");
  avatarSlot.className = "sns-avatar-slot";
  if (showAvatar) {
    avatarSlot.innerHTML = `<img class="sns-avatar-img" src="${escapeHtml(getContactAvatarSrc(contact))}" alt="${escapeHtml(contact.name)}" decoding="async" />`;
  }

  const bubble = document.createElement("div");
  bubble.className = "sns-bubble-ai is-thinking";
  const isWaiting = pr.status === "waiting" || pr.waitingForInput;
  const labelText = pr.status === "dispatching"
    ? "派发中…"
    : (isWaiting ? "等待你的回复 · 直接发消息继续" : `执行中 · ${formatElapsedMMSS(pr.startedAt)}`);

  bubble.innerHTML = `
    <div class="sns-async-run-row">
      <span class="sns-thinking-toggle">
        <span class="sns-thinking-bars" aria-hidden="true"><i></i><i></i><i></i></span>
        <span class="sns-async-run-label${isWaiting ? " is-waiting" : ""}" data-async-run-label="1">${escapeHtml(labelText)}</span>
      </span>
      <button type="button" class="sns-async-refresh-btn" aria-label="立即刷新">刷新</button>
    </div>
  `;
  bubble.querySelector(".sns-async-refresh-btn").addEventListener("click", () => {
    haptic("light");
    pollActiveT3Run({ immediate: true });
  });

  row.appendChild(avatarSlot);
  row.appendChild(bubble);
  turn.appendChild(row);
  return turn;
}

function isT3ModelId(model) {
  const s = String(model || "").trim();
  return s === "t3" || s.startsWith("t3/");
}

function canUseT3Bridge() {
  const pf = getActiveAIProfile();
  if (!pf || pf.provider !== "openai" || !pf.hasApiKey) return false;
  return Boolean(
    isT3ModelId(pf.model)
    || (Array.isArray(pf.cachedModels) && pf.cachedModels.some(isT3ModelId))
    || snsContactsLoadedFromBridge
  );
}

async function syncDailyMissionFromBridge() {
  // Cloud MCP daily_mission is authoritative once received; bridge is only a legacy fallback
  if (dailyMissionCache?._origin === "cloud") return false;
  if (dailyMissionSyncInFlight || !canUseT3Bridge() || !aiClient?.getT3DailyMission) return false;
  dailyMissionSyncInFlight = true;
  try {
    const res = await aiClient.getT3DailyMission();
    const m = res?.ok ? res.data?.mission : null;
    if (m && /^\d{4}-\d{2}-\d{2}$/.test(String(m.dateKey || "")) && m.main) {
      const prevSig = dailyMissionCache ? `${dailyMissionCache.dateKey}|${dailyMissionCache.main}|${dailyMissionCache.sub}` : "";
      const nextSig = `${m.dateKey}|${m.main}|${m.sub || ""}`;
      dailyMissionCache = { ...m, _origin: "bridge" };
      try { localStorage.setItem(DAILY_MISSION_CACHE_KEY, JSON.stringify(dailyMissionCache)); } catch {}
      if (prevSig !== nextSig && currentView === "today") {
        updateTodayMissionBanner();
      }
      return true;
    }
    return false;
  } finally {
    dailyMissionSyncInFlight = false;
  }
}

function resolveDailyMissionForDate(dateKey) {
  const m = dailyMissionCache;
  if (!m || typeof m !== "object") return { main: "", sub: "" };
  const main = typeof m.main === "string" ? m.main.trim() : "";
  let sub = "";
  const rawSub = typeof m.sub === "string" ? m.sub.trim() : "";
  if (rawSub) {
    if (m.pin) {
      sub = rawSub;
    } else if (m.dateKey) {
      if (m.dateKey === dateKey) sub = rawSub;
    } else if (m.subUpdatedAt > 0) {
      const ttlMs = (Number(m.ttlHours) || 48) * 3600000;
      if (Date.now() - Number(m.subUpdatedAt) <= ttlMs) sub = rawSub;
    } else {
      sub = rawSub;
    }
  }
  return { main, sub };
}

function updateTodayMissionBanner(dateKey = viewingDateKey, primaryPalaceArg = undefined, highlightSlotIdArg = undefined) {
  const missionMainEl = document.getElementById("mission-main-text");
  const missionSubEl = document.getElementById("mission-sub-text");
  if (!missionMainEl || !missionSubEl) return;

  const bjNow = getBeijingNow();
  const isToday = dateKey === bjNow.dateKey;
  const primaryPalace = primaryPalaceArg !== undefined ? primaryPalaceArg : getPrimaryPalace(dateKey);
  const highlightSlotId = highlightSlotIdArg !== undefined
    ? highlightSlotIdArg
    : (isToday && scheduleData ? (scheduleData.slots?.[getSlotIndexByHour(bjNow.hour)]?.id || null) : null);

  const remote = resolveDailyMissionForDate(dateKey);

  // Line 1 (slow variable): cloud/MCP steady arc first, else local palace / student life fallback
  let nextMain = remote.main;
  if (!nextMain) {
    if (primaryPalace && computeDaysDiff(dateKey, primaryPalace.targetDate) >= 0) {
      nextMain = `备战 · ${primaryPalace.title}`;
    } else {
      nextMain = "认真地度过学生生活";
    }
  }

  // Line 2 (fast variable with dateKey/TTL expiry): cloud/MCP focus first, else local live fallback
  let nextSub = remote.sub;
  if (!nextSub) {
    const activeCourses = getQuests().filter((q) => q.status !== "archived" && q.kind === "course");
    const firstCourse = activeCourses[0];
    const currentSlotItems = highlightSlotId ? getSlotItems(dateKey, highlightSlotId) : [];
    const nextUndone = currentSlotItems.find((it) => !it.done);

    if (nextUndone) {
      nextSub = nextUndone.text;
    } else if (firstCourse) {
      nextSub = `推进 ${firstCourse.title}（${computeQuestPct(firstCourse)}%）`;
    } else {
      nextSub = "挑一件小事推进，然后安心放松";
    }
  }

  if (missionMainEl.textContent !== nextMain) missionMainEl.textContent = nextMain;
  if (missionSubEl.textContent !== nextSub) missionSubEl.textContent = nextSub;
}

function applyCloudDailyMission(mission) {
  if (!mission || typeof mission !== "object") return;
  const next = {
    main: typeof mission.main === "string" ? mission.main : "",
    sub: typeof mission.sub === "string" ? mission.sub : "",
    dateKey: typeof mission.dateKey === "string" ? mission.dateKey : "",
    pin: Boolean(mission.pin),
    ttlHours: Number(mission.ttlHours) || 48,
    source: typeof mission.source === "string" ? mission.source : "",
    updatedAt: Number(mission.updatedAt || 0),
    subUpdatedAt: Number(mission.subUpdatedAt || 0),
    version: Number(mission.version || 0),
    _origin: "cloud"
  };
  const prevSig = dailyMissionCache
    ? `${dailyMissionCache._origin}|${dailyMissionCache.version}|${dailyMissionCache.main}|${dailyMissionCache.sub}|${dailyMissionCache.dateKey}|${dailyMissionCache.pin}`
    : "";
  const nextSig = `${next._origin}|${next.version}|${next.main}|${next.sub}|${next.dateKey}|${next.pin}`;
  if (prevSig === nextSig) return;
  dailyMissionCache = next;
  try { localStorage.setItem(DAILY_MISSION_CACHE_KEY, JSON.stringify(next)); } catch {}
  if (currentView === "today") {
    updateTodayMissionBanner();
  }
}

async function syncSnsContactsFromBridge() {
  if (!canUseT3Bridge()) return false;
  const res = await aiClient.listT3Contacts();
  if (!res?.ok || !Array.isArray(res.data?.contacts)) return false;
  snsContactsLoadedFromBridge = true;
  if (res.data.environment) snsEnvironment = res.data.environment;
  if (Array.isArray(res.data.models) && res.data.models.length > 0) {
    snsAvailableT3Models = res.data.models;
  }
  snsContacts = res.data.contacts;
  if (!snsContacts.some((c) => c.id === activeContactId)) {
    activeContactId = snsContacts[0]?.id || "futaba";
  }
  saveSnsContactsCache();
  renderSns();
  return true;
}

async function refreshRemoteThreadsForContact(contactId) {
  if (!canUseT3Bridge()) return;
  const seq = (snsRemoteThreadsSeqByContact[contactId] || 0) + 1;
  snsRemoteThreadsSeqByContact[contactId] = seq;
  snsRemoteThreadsLoadingByContact[contactId] = true;
  if (isSnsSidebarOpen) renderSnsThreadsDrawer();
  const res = await aiClient.listT3Threads(contactId);
  if (snsRemoteThreadsSeqByContact[contactId] !== seq) return;
  snsRemoteThreadsLoadingByContact[contactId] = false;
  if (res?.ok && Array.isArray(res.data?.threads)) {
    snsRemoteThreadsByContact[contactId] = res.data.threads;
  }
  if (isSnsSidebarOpen) renderSnsThreadsDrawer();
}

async function openRemoteT3Thread(contact, remoteThread) {
  const seq = ++snsOpenRemoteSeq;
  const dateKey = remoteThread.updatedAt
    ? String(remoteThread.updatedAt).slice(0, 10)
    : getBeijingNow().dateKey;
  const updatedTs = remoteThread.updatedAt ? Date.parse(remoteThread.updatedAt) || Date.now() : Date.now();
  let existing = snsThreadStore.threads.find(
    (t) => t.t3ThreadId === remoteThread.threadId && (t.contactId || "futaba") === contact.id
  );
  if (!existing) {
    existing = {
      id: `t3-${remoteThread.threadId.replace(/[^A-Za-z0-9_-]/g, "").slice(-16)}-${Date.now().toString(36).slice(-3)}`,
      contactId: contact.id,
      t3ThreadId: remoteThread.threadId,
      title: remoteThread.title || "T3 对话",
      dateKey,
      updatedAt: updatedTs,
      messages: []
    };
    snsThreadStore.threads.unshift(existing);
  } else {
    existing.title = remoteThread.title || existing.title;
    existing.dateKey = dateKey;
    existing.updatedAt = updatedTs;
  }

  // Instant optimistic switch: close drawer and show cached messages or a crisp loading indicator immediately.
  activeContactId = contact.id;
  snsPendingQuotes = [];
  snsSelectionDraft = null;
  snsThreadStore.activeThreadId = existing.id;
  snsSyncingThreadId = remoteThread.threadId;
  saveSnsContactsCache();
  saveSnsThreads(snsThreadStore);
  closeSnsOverlays();
  haptic("selection");
  renderSns(true);

  const res = await aiClient.getT3Thread(contact.id, remoteThread.threadId, 35);
  if (snsSyncingThreadId === remoteThread.threadId) {
    snsSyncingThreadId = null;
  }
  if (seq !== snsOpenRemoteSeq) {
    if (snsThreadStore.activeThreadId === existing.id) renderSns(false);
    return;
  }
  if (!res?.ok) {
    showToast(res?.error || "拉取线程失败");
    renderSns(false);
    return;
  }
  const rt = res.data?.thread || null;
  const rtStatus = String(rt?.status || "").toLowerCase();
  const isWaiting = Boolean(rt?.waitingForInput || Number(rt?.pendingRequestCount || 0) > 0);
  const isRunning = rtStatus === "running" || rtStatus === "starting" || rtStatus === "queued" || rtStatus === "pending" || Boolean(rt?.activeRunId);
  const bubbles = convertRemoteMessagesToBubbles(res.data?.messages || [], Boolean(contact.isNavi));
  const merged = mergeRemoteBubblesWithLocal(existing, bubbles, isRunning || isWaiting);
  if (merged.length > 0 || !(existing.messages?.length)) {
    existing.messages = merged.map((m) => {
      if (m.memoryOps) {
        const { memoryOps, ...clean } = m;
        return clean;
      }
      return m;
    });
  }
  if (rt?.title) {
    existing.title = rt.title;
  }
  if (isRunning || isWaiting) {
    existing.pendingRun = {
      ...(existing.pendingRun || {}),
      runId: rt?.activeRunId || rt?.latestRunId || existing.pendingRun?.runId || null,
      startedAt: existing.pendingRun?.startedAt || Date.now(),
      status: isWaiting ? "waiting" : "running",
      waitingForInput: isWaiting,
      sawRun: true
    };
    existing.remoteStatus = isWaiting ? "waiting" : "running";
  } else {
    existing.pendingRun = null;
    existing.remoteStatus = rtStatus || "idle";
  }
  saveSnsThreads(snsThreadStore);
  renderSns(snsThreadStore.activeThreadId === existing.id);
  if (isRunning || isWaiting) ensureT3RunPolling(2000);
}

function selectSnsContact(contactId) {
  if (!snsContacts.some((c) => c.id === contactId)) return;
  activeContactId = contactId;
  snsSwipedThreadId = null;
  snsPendingQuotes = [];
  snsSelectionDraft = null;
  closeSnsComposerPopovers();
  saveSnsContactsCache();
  const target = getActiveSnsThread();
  snsThreadStore.activeThreadId = target.id;
  saveSnsThreads(snsThreadStore);
  refreshRemoteThreadsForContact(contactId);
  ensureSkillsLoadedForContact(contactId);
  haptic("selection");
  renderSns(true);
}

function renderSnsContactsRail() {
  const host = document.getElementById("sns-contacts-rail");
  if (!host) return;
  host.innerHTML = "";
  for (const c of snsContacts) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `sns-rail-item${c.id === activeContactId ? " is-active" : ""}`;
    btn.setAttribute("aria-label", c.name);
    btn.title = c.name;
    btn.innerHTML = `<img src="${escapeHtml(getContactAvatarSrc(c))}" alt="${escapeHtml(c.name)}" decoding="async" />`;
    btn.addEventListener("click", () => {
      if (c.id === activeContactId) {
        refreshRemoteThreadsForContact(c.id);
        return;
      }
      selectSnsContact(c.id);
    });
    host.appendChild(btn);
  }
}

async function openSnsContactModal(mode, contactId = null) {
  isSnsSidebarOpen = false;
  isSnsMemoryOpen = false;
  snsContactModalMode = mode;
  snsEditingContactId = mode === "edit" ? contactId : null;
  const contact = mode === "edit"
    ? snsContacts.find((c) => c.id === contactId)
    : null;
  snsDraftAvatarId = contact?.avatar || (mode === "add" ? "makoto" : "futaba");

  const titleEl = document.getElementById("sns-contact-modal-title");
  const nameEl = document.getElementById("sns-contact-name");
  const envEl = document.getElementById("sns-contact-env-badge");
  const modelEl = document.getElementById("sns-contact-model");
  const pathWrap = document.getElementById("sns-contact-path-wrap");
  const pathEl = document.getElementById("sns-contact-path");
  const delBtn = document.getElementById("btn-sns-contact-delete");
  const statusEl = document.getElementById("sns-contact-modal-status");

  if (titleEl) titleEl.textContent = mode === "edit" ? "编辑好友" : "添加好友";
  if (nameEl) nameEl.value = contact?.name || "";
  const envName = String(snsEnvironment?.name || "Mac").trim();
  if (envEl) envEl.textContent = envName.includes("本机") ? envName : `${envName} · 本机`;
  if (statusEl) {
    statusEl.textContent = "";
    statusEl.classList.remove("is-err");
  }
  if (delBtn) delBtn.classList.toggle("is-hidden", mode !== "edit" || Boolean(contact?.builtIn));
  if (pathWrap) pathWrap.style.display = contact?.builtIn ? "none" : "flex";
  if (pathEl) pathEl.value = contact?.projectPath || "";

  if (modelEl) {
    const models = [...new Set([...(snsAvailableT3Models || []), contact?.model || "t3/default"])];
    modelEl.innerHTML = models
      .map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`)
      .join("");
    modelEl.value = contact?.model || models[0] || "t3/default";
  }

  renderSnsAvatarPicker();
  renderSns();

  if (!contact?.builtIn) {
    await loadSnsFolderBrowser(contact?.projectPath || "");
  }
}

function renderSnsAvatarPicker() {
  const host = document.getElementById("sns-avatar-picker");
  if (!host) return;
  const items = (avatarsCatalog?.length ? avatarsCatalog : [
    { id: "futaba", name: "双叶", file: "assets/avatars/futaba.png" },
    { id: "makoto", name: "新岛真", file: "assets/avatars/makoto.png" },
    { id: "kasumi", name: "芳泽霞", file: "assets/avatars/kasumi.png" },
    { id: "ann", name: "高卷杏", file: "assets/avatars/ann.png" },
    { id: "sumire", name: "芳泽堇", file: "assets/avatars/sumire.png" },
    { id: "kawakami", name: "川上贞代", file: "assets/avatars/kawakami.png" },
    { id: "haru", name: "奥村春", file: "assets/avatars/haru.png" },
    { id: "phantom", name: "怪盗团", file: "assets/avatars/phantom.png" }
  ]);
  host.innerHTML = "";
  for (const item of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `sns-avatar-opt${item.id === snsDraftAvatarId ? " is-picked" : ""}`;
    btn.innerHTML = `<img src="./${escapeHtml(item.file)}" alt="${escapeHtml(item.name)}" decoding="async" /><span>${escapeHtml(item.name)}</span>`;
    btn.addEventListener("click", () => {
      snsDraftAvatarId = item.id;
      haptic("selection");
      renderSnsAvatarPicker();
    });
    host.appendChild(btn);
  }
}

async function loadSnsFolderBrowser(dirPath = "") {
  const listEl = document.getElementById("sns-folder-list");
  const crumbEl = document.getElementById("sns-folder-crumb");
  const upBtn = document.getElementById("btn-sns-folder-up");
  const pathEl = document.getElementById("sns-contact-path");
  if (!listEl) return;

  const seq = ++snsBrowserSeq;
  listEl.innerHTML = `<li class="sns-threads-empty">加载目录…</li>`;
  const res = await aiClient.browseT3Fs(dirPath);
  if (seq !== snsBrowserSeq || !snsContactModalMode) return;
  if (!res?.ok) {
    listEl.innerHTML = `<li class="sns-threads-empty">${escapeHtml(res?.error || "无法访问本机目录")}</li>`;
    if (upBtn) upBtn.disabled = true;
    return;
  }
  snsBrowserState = res.data;
  if (crumbEl) crumbEl.textContent = res.data.currentPath || "~";
  if (pathEl && !pathEl.value.trim()) pathEl.value = res.data.currentPath || "";
  if (upBtn) upBtn.disabled = !res.data.parentPath;

  listEl.innerHTML = "";
  const entries = Array.isArray(res.data.entries) ? res.data.entries : [];
  if (entries.length === 0) {
    listEl.innerHTML = `<li class="sns-threads-empty">无子文件夹</li>`;
    return;
  }
  for (const entry of entries) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sns-folder-item";
    btn.innerHTML = `<span>${escapeHtml(entry.name)}</span>${entry.isGitRepo ? '<span class="sns-folder-git">GIT</span>' : ""}`;
    btn.addEventListener("click", () => {
      if (pathEl) pathEl.value = entry.path;
      loadSnsFolderBrowser(entry.path);
    });
    li.appendChild(btn);
    listEl.appendChild(li);
  }
}

async function saveSnsContactFromModal() {
  const statusEl = document.getElementById("sns-contact-modal-status");
  const nameEl = document.getElementById("sns-contact-name");
  const modelEl = document.getElementById("sns-contact-model");
  const pathEl = document.getElementById("sns-contact-path");
  const saveBtn = document.getElementById("btn-sns-contact-save");

  const name = String(nameEl?.value || "").trim();
  const model = String(modelEl?.value || "t3/default").trim();
  const projectPath = String(pathEl?.value || "").trim();
  const editingContact = snsContactModalMode === "edit"
    ? snsContacts.find((c) => c.id === snsEditingContactId)
    : null;

  const setStatus = (msg, isErr = false) => {
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.classList.toggle("is-err", isErr);
  };

  if (!name) {
    setStatus("请填写好友昵称", true);
    return;
  }
  if (!editingContact?.builtIn && !projectPath) {
    setStatus("请选择或填写项目目录", true);
    return;
  }
  if (saveBtn) saveBtn.disabled = true;
  setStatus("正在绑定 T3 项目…");

  try {
    const res = snsContactModalMode === "edit" && editingContact
      ? await aiClient.updateT3Contact(editingContact.id, {
        name,
        avatar: snsDraftAvatarId,
        model,
        ...(editingContact.builtIn ? {} : { projectPath })
      })
      : await aiClient.createT3Contact({
        name,
        avatar: snsDraftAvatarId,
        model,
        projectPath
      });
    if (!res?.ok) {
      setStatus(res?.error || "保存失败", true);
      return;
    }
    if (Array.isArray(res.data?.contacts)) {
      snsContacts = res.data.contacts;
    }
    const saved = res.data?.contact;
    if (saved?.id) {
      activeContactId = saved.id;
    }
    saveSnsContactsCache();
    snsContactModalMode = null;
    snsEditingContactId = null;
    haptic("medium");
    showToast(saved ? `已绑定 ${saved.name}` : "已保存");
    refreshRemoteThreadsForContact(activeContactId);
    renderSns(true);
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

async function deleteSnsContactFromModal() {
  if (!snsEditingContactId || snsEditingContactId === "futaba") return;
  const statusEl = document.getElementById("sns-contact-modal-status");
  const res = await aiClient.deleteT3Contact(snsEditingContactId);
  if (!res?.ok) {
    if (statusEl) {
      statusEl.textContent = res?.error || "删除失败";
      statusEl.classList.add("is-err");
    }
    return;
  }
  if (Array.isArray(res.data?.contacts)) {
    snsContacts = res.data.contacts;
  }
  if (snsStreamState) {
    const activeStreamThread = snsThreadStore.threads.find((t) => t.id === snsStreamState.threadId);
    if (activeStreamThread && (activeStreamThread.contactId || "futaba") === snsEditingContactId) {
      snsStreamState.cancelFn?.();
    }
  }
  delete snsRemoteThreadsByContact[snsEditingContactId];
  delete snsRemoteThreadsLoadingByContact[snsEditingContactId];
  delete snsRemoteThreadsSeqByContact[snsEditingContactId];
  snsThreadStore.threads = snsThreadStore.threads.filter((t) => (t.contactId || "futaba") !== snsEditingContactId);
  activeContactId = "futaba";
  saveSnsContactsCache();
  saveSnsThreads(snsThreadStore);
  snsContactModalMode = null;
  snsEditingContactId = null;
  haptic("light");
  renderSns(true);
}

function formatSidebarThreadMeta(isoOrMs, fallbackDateKey, todayDateKey) {
  let ms = 0;
  if (typeof isoOrMs === "number" && Number.isFinite(isoOrMs)) {
    ms = isoOrMs;
  } else if (typeof isoOrMs === "string" && isoOrMs.trim()) {
    const parsed = Date.parse(isoOrMs);
    if (Number.isFinite(parsed)) ms = parsed;
  }
  const nowBj = getBeijingNow();
  const todayStr = todayDateKey || nowBj.dateKey;
  const todayMid = Date.parse(`${todayStr}T00:00:00+08:00`);
  if (!ms) {
    const dk = fallbackDateKey || todayStr;
    if (dk === todayStr) return { bucket: "today", label: "今天" };
    const dkMid = Date.parse(`${dk}T00:00:00+08:00`);
    const diffDays = Number.isFinite(dkMid) ? Math.round((todayMid - dkMid) / 86400000) : 99;
    if (diffDays === 1) return { bucket: "week", label: "昨天" };
    const { month, day } = parseDateKey(dk);
    return { bucket: diffDays <= 7 ? "week" : "older", label: `${month}/${day}` };
  }

  const bjDate = new Date(ms + 8 * 3600000);
  const y = bjDate.getUTCFullYear();
  const m = String(bjDate.getUTCMonth() + 1).padStart(2, "0");
  const d = String(bjDate.getUTCDate()).padStart(2, "0");
  const dk = `${y}-${m}-${d}`;
  const hh = String(bjDate.getUTCHours()).padStart(2, "0");
  const mm = String(bjDate.getUTCMinutes()).padStart(2, "0");
  if (dk === todayStr) return { bucket: "today", label: `${hh}:${mm}` };
  const dkMid = Date.parse(`${dk}T00:00:00+08:00`);
  const diffDays = Number.isFinite(dkMid) ? Math.round((todayMid - dkMid) / 86400000) : 99;
  if (diffDays === 1) return { bucket: "week", label: "昨天" };
  if (diffDays > 1 && diffDays <= 6) {
    const wdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    return { bucket: "week", label: wdays[bjDate.getUTCDay()] || `${Number(m)}/${Number(d)}` };
  }
  return { bucket: diffDays <= 7 ? "week" : "older", label: `${Number(m)}/${Number(d)}` };
}

function attachThreadRowSwipe(li, rowId, { onOpen, onDelete }) {
  const fg = li.querySelector(".sns-swipe-fg");
  const delBtn = li.querySelector(".sns-swipe-del");
  const DEL_W = 66;
  let drag = null;
  let suppressClickUntil = 0;

  const setOffset = (px) => {
    fg.style.transform = px ? `translateX(${px}px)` : "";
  };

  if (snsSwipedThreadId === rowId) {
    li.classList.add("is-open-del");
    setOffset(-DEL_W);
  }

  const closeOtherSwipedRows = () => {
    const parent = li.closest("#sns-threads-list");
    if (!parent) return;
    parent.querySelectorAll(".sns-swipe-row.is-open-del").forEach((other) => {
      if (other !== li) {
        other.classList.remove("is-open-del");
        const otherFg = other.querySelector(".sns-swipe-fg");
        if (otherFg) otherFg.style.transform = "";
      }
    });
  };

  fg.addEventListener("touchstart", (ev) => {
    if (ev.touches.length !== 1) return;
    const t = ev.touches[0];
    drag = {
      x0: t.clientX,
      y0: t.clientY,
      startOffset: snsSwipedThreadId === rowId ? -DEL_W : 0,
      locked: null,
      offset: snsSwipedThreadId === rowId ? -DEL_W : 0
    };
  }, { passive: true });

  fg.addEventListener("touchmove", (ev) => {
    if (!drag || ev.touches.length !== 1) return;
    const t = ev.touches[0];
    const dx = t.clientX - drag.x0;
    const dy = t.clientY - drag.y0;
    if (!drag.locked) {
      if (Math.hypot(dx, dy) < 8) return;
      if (Math.abs(dy) >= Math.abs(dx) * 0.9) {
        drag = null;
        return;
      }
      drag.locked = "h";
      closeOtherSwipedRows();
      li.classList.add("is-swiping");
    }
    ev.preventDefault();
    const raw = drag.startOffset + dx;
    const clamped = Math.max(-DEL_W - 14, Math.min(0, raw));
    drag.offset = clamped;
    setOffset(clamped);
  }, { passive: false });

  const endSwipe = () => {
    if (!drag) return;
    const state = drag;
    drag = null;
    li.classList.remove("is-swiping");
    if (state.locked !== "h") return;
    suppressClickUntil = Date.now() + 260;
    const shouldOpen = state.offset <= -DEL_W * 0.42;
    if (shouldOpen) {
      snsSwipedThreadId = rowId;
      li.classList.add("is-open-del");
      setOffset(-DEL_W);
      haptic("selection");
    } else {
      if (snsSwipedThreadId === rowId) snsSwipedThreadId = null;
      li.classList.remove("is-open-del");
      setOffset(0);
    }
  };

  fg.addEventListener("touchend", endSwipe, { passive: true });
  fg.addEventListener("touchcancel", endSwipe, { passive: true });

  fg.addEventListener("click", () => {
    if (Date.now() < suppressClickUntil) return;
    if (snsSwipedThreadId === rowId) {
      snsSwipedThreadId = null;
      li.classList.remove("is-open-del");
      setOffset(0);
      return;
    }
    if (snsSwipedThreadId) {
      snsSwipedThreadId = null;
      closeOtherSwipedRows();
    }
    onOpen();
  });

  delBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    snsSwipedThreadId = null;
    onDelete();
  });
}

async function deleteRemoteT3Thread(contact, rt) {
  if (!contact || !rt?.threadId) return;
  const cid = contact.id;
  const tid = rt.threadId;
  const prevList = Array.isArray(snsRemoteThreadsByContact[cid])
    ? [...snsRemoteThreadsByContact[cid]]
    : [];
  snsRemoteThreadsByContact[cid] = prevList.filter((item) => item.threadId !== tid);

  const localIdx = snsThreadStore.threads.findIndex((t) => t.t3ThreadId === tid);
  const wasActive = localIdx !== -1 && snsThreadStore.threads[localIdx].id === snsThreadStore.activeThreadId;
  if (localIdx !== -1) {
    if (isSnsBusy && snsStreamState?.threadId === snsThreadStore.threads[localIdx].id) {
      stopSnsStreaming();
    }
    snsThreadStore.threads.splice(localIdx, 1);
    if (wasActive) {
      const nextSame = snsThreadStore.threads.find((t) => (t.contactId || "futaba") === cid);
      if (nextSame) {
        snsThreadStore.activeThreadId = nextSame.id;
      } else {
        const fresh = createEmptyThread(getBeijingNow().dateKey);
        fresh.contactId = cid;
        snsThreadStore.threads.unshift(fresh);
        snsThreadStore.activeThreadId = fresh.id;
      }
    }
    saveSnsThreads(snsThreadStore);
  }

  haptic("light");
  renderSns(false);

  const res = await aiClient.hideT3Thread(cid, tid);
  if (!res?.ok) {
    snsRemoteThreadsByContact[cid] = prevList;
    showToast("删除失败", res?.error || "请稍后重试");
    renderSns(false);
  } else {
    showToast("已删除对话");
  }
}

function renderSnsThreadsDrawer() {
  const activeContact = getActiveContact();
  const activeThread = getActiveSnsThread();
  const host = document.getElementById("sns-threads-list");
  const memBadge = document.getElementById("sns-mem-badge");
  const footDot = document.getElementById("sns-sidebar-dot");
  const footModel = document.getElementById("sns-sidebar-model");
  const naviShortcuts = document.getElementById("sns-navi-shortcuts");
  const stripName = document.getElementById("sns-active-contact-name");
  const stripSub = document.getElementById("sns-active-contact-sub");

  renderSnsContactsRail();

  if (naviShortcuts) naviShortcuts.style.display = activeContact.isNavi ? "" : "none";
  if (stripName) stripName.textContent = activeContact.name;
  if (stripSub) {
    const baseSub = activeContact.isNavi
      ? (activeContact.subtitle || "生活与学习")
      : (shortProjectLabel(activeContact.projectPath) || activeContact.model || "T3 项目");
    stripSub.textContent = `${baseSub} · 编辑 ›`;
  }

  if (memBadge) memBadge.textContent = String(getNaviMemories().length);

  const activeProfile = getActiveAIProfile();
  const isReady = Boolean(activeProfile?.hasApiKey && activeProfile?.model);
  if (footDot) footDot.classList.toggle("is-ready", isReady);
  if (footModel) {
    if (isReady) {
      const modelShort = formatModelDisplay(getEffectiveActiveModelId()).short;
      const envName = String(snsEnvironment?.name || "Mac").trim();
      footModel.textContent = `${modelShort} · ${envName}`.slice(0, 26);
    } else {
      footModel.textContent = "未连接接口";
    }
  }

  if (!host) return;
  host.innerHTML = "";

  const todayKey = getBeijingNow().dateKey;
  const remoteThreads = snsRemoteThreadsByContact[activeContact.id];

  const renderGroupedRows = (items) => {
    const groups = [
      { key: "today", title: "今天", rows: [] },
      { key: "week", title: "近 7 天", rows: [] },
      { key: "older", title: "更早", rows: [] }
    ];
    for (const item of items) {
      const g = groups.find((x) => x.key === item.bucket) || groups[2];
      g.rows.push(item);
    }
    for (const g of groups) {
      if (g.rows.length === 0) continue;
      const heading = document.createElement("div");
      heading.className = "sns-thread-group-label";
      heading.textContent = g.title;
      host.appendChild(heading);

      const ul = document.createElement("ul");
      ul.className = "sns-thread-group-list";
      for (const item of g.rows) {
        const li = document.createElement("li");
        li.className = `sns-swipe-row${item.isActive ? " is-active" : ""}`;
        li.innerHTML = `
          <button type="button" class="sns-swipe-fg">
            <span class="sns-thread-row-main">
              ${item.isRunning ? '<span class="sns-thread-status-dot" aria-label="运行中"></span>' : ""}
              <span class="sns-thread-title">${escapeHtml(item.title)}</span>
            </span>
            <span class="sns-thread-time">${escapeHtml(item.timeLabel)}</span>
          </button>
          <button type="button" class="sns-swipe-del" aria-label="删除对话">删除</button>
        `;
        attachThreadRowSwipe(li, item.rowId, {
          onOpen: item.onOpen,
          onDelete: item.onDelete
        });
        ul.appendChild(li);
      }
      host.appendChild(ul);
    }
  };

  if (Array.isArray(remoteThreads) && remoteThreads.length > 0) {
    const mapped = remoteThreads.map((rt) => {
      const meta = formatSidebarThreadMeta(rt.updatedAt || rt.createdAt, todayKey, todayKey);
      return {
        rowId: `rt:${rt.threadId}`,
        title: rt.title || "新对话",
        isActive: activeThread.t3ThreadId === rt.threadId,
        isRunning: Boolean(rt.status === "running" || rt.status === "starting" || rt.activeRunId),
        bucket: meta.bucket,
        timeLabel: meta.label,
        onOpen: () => openRemoteT3Thread(activeContact, rt),
        onDelete: () => deleteRemoteT3Thread(activeContact, rt)
      };
    });
    renderGroupedRows(mapped);
    return;
  }

  if (snsRemoteThreadsLoadingByContact[activeContact.id]) {
    host.innerHTML = `<div class="sns-threads-empty">同步 T3 对话…</div>`;
    return;
  }

  const localList = snsThreadStore.threads.filter((t) => (t.contactId || "futaba") === activeContact.id);
  if (localList.length === 0) {
    host.innerHTML = `<div class="sns-threads-empty">暂无对话，点「+ 新对话」开始</div>`;
    return;
  }

  const mappedLocal = localList.map((th) => {
    const meta = formatSidebarThreadMeta(th.updatedAt, th.dateKey || todayKey, todayKey);
    return {
      rowId: `loc:${th.id}`,
      title: th.title || "新对话",
      isActive: th.id === activeThread.id,
      isRunning: Boolean(th.pendingRun),
      bucket: meta.bucket,
      timeLabel: meta.label,
      onOpen: () => {
        snsThreadStore.activeThreadId = th.id;
        saveSnsThreads(snsThreadStore);
        closeSnsOverlays();
        haptic("selection");
        renderSns(true);
      },
      onDelete: () => deleteSnsThread(th.id)
    };
  });
  renderGroupedRows(mappedLocal);
}

function renderSnsMemoryDrawer() {
  const list = document.getElementById("sns-memories-list");
  const countEl = document.getElementById("sns-mem-count");
  const meterEl = document.getElementById("sns-mem-meter");
  const memories = getNaviMemories();
  if (countEl) countEl.textContent = `${memories.length} / ${MAX_NAVI_MEMORIES}`;
  if (meterEl) {
    const filled = Math.min(10, Math.ceil((memories.length / MAX_NAVI_MEMORIES) * 10));
    meterEl.innerHTML = Array.from({ length: 10 }, (_, idx) => `<span class="sns-mem-seg${idx < filled ? " is-on" : ""}"></span>`).join("");
  }
  if (!list) return;
  list.innerHTML = "";

  if (memories.length === 0) {
    list.innerHTML = `
      <li class="sns-memory-empty">
        <img src="./assets/landmarks/cafe-nightdesk.png" alt="" />
        <span>聊天时随口告诉 Navi 你的习惯、近况或课程，会自动记在这里，跨对话不再重复解释。</span>
      </li>
    `;
    return;
  }

  for (const mem of memories) {
    const li = document.createElement("li");
    li.className = "sns-memory-item";
    li.innerHTML = `
      <span class="sns-memory-dot" aria-hidden="true"></span>
      <span class="sns-memory-text">${escapeHtml(mem.text)}</span>
      <button type="button" class="sns-memory-del" aria-label="删除记忆">×</button>
    `;
    li.querySelector(".sns-memory-del").addEventListener("click", () => {
      appState.naviMemories = getNaviMemories().filter((m) => m.id !== mem.id);
      saveState();
      haptic("light");
      renderSns();
    });
    list.appendChild(li);
  }
}

function startNewSnsThread() {
  const contact = getActiveContact();
  snsPendingQuotes = [];
  snsSelectionDraft = null;
  closeSnsComposerPopovers();
  const prev = getActiveSnsThread();
  if (prev && (prev.messages || []).length > 0) {
    prev.digest = deriveThreadDigest(prev);
  }
  const existingEmpty = snsThreadStore.threads.find(
    (t) => (t.contactId || "futaba") === contact.id && (t.messages || []).length === 0
  );
  if (existingEmpty) {
    existingEmpty.t3ThreadId = null;
    snsThreadStore.activeThreadId = existingEmpty.id;
  } else {
    const fresh = createEmptyThread(getBeijingNow().dateKey);
    fresh.contactId = contact.id;
    fresh.t3ThreadId = null;
    snsThreadStore.threads.unshift(fresh);
    snsThreadStore.activeThreadId = fresh.id;
  }
  saveSnsThreads(snsThreadStore);
  closeSnsOverlays();
  haptic("light");
  renderSns(true);
}

function deleteSnsThread(threadId) {
  if (isSnsBusy && snsStreamState?.threadId === threadId) {
    stopSnsStreaming();
  }
  snsThreadStore.threads = snsThreadStore.threads.filter((t) => t.id !== threadId);
  if (snsThreadStore.threads.length === 0) {
    const fresh = createEmptyThread(getBeijingNow().dateKey);
    snsThreadStore.threads.push(fresh);
    snsThreadStore.activeThreadId = fresh.id;
  } else if (!snsThreadStore.threads.some((t) => t.id === snsThreadStore.activeThreadId)) {
    snsThreadStore.activeThreadId = snsThreadStore.threads[0].id;
  }
  saveSnsThreads(snsThreadStore);
  haptic("light");
  renderSns(true);
}

function populateProfileFormFields(profile) {
  const nameEl = document.getElementById("sns-cfg-name");
  const urlEl = document.getElementById("sns-cfg-url");
  const modelEl = document.getElementById("sns-cfg-model");
  const keyEl = document.getElementById("sns-cfg-key");
  const filterEl = document.getElementById("sns-model-filter");

  snsModelFilter = "";
  if (filterEl) filterEl.value = "";
  if (profile) {
    snsDraftProvider = profile.provider === "gemini" ? "gemini" : "openai";
    if (nameEl) nameEl.value = profile.name || "";
    if (urlEl) urlEl.value = profile.baseUrl || "";
    if (modelEl) modelEl.value = profile.model || "";
  } else {
    snsDraftProvider = "openai";
    if (nameEl) nameEl.value = "";
    if (urlEl) urlEl.value = "";
    if (modelEl) modelEl.value = "";
  }
  if (keyEl) keyEl.value = "";
}

function renderSnsModelPresets(modelEl) {
  const picker = document.getElementById("sns-models-picker");
  const host = document.getElementById("sns-model-presets");
  const filterEl = document.getElementById("sns-model-filter");
  if (!host || !modelEl || !picker) return;

  const editing = getEditingAIProfile();
  const discovered = editing?.cachedModels || [];
  const currentVal = modelEl.value.trim();

  picker.classList.toggle("is-hidden", !showSnsModelsPicker || discovered.length === 0);
  if (!showSnsModelsPicker || discovered.length === 0) return;

  if (filterEl) {
    filterEl.classList.toggle("is-hidden", discovered.length <= 6);
  }

  host.innerHTML = "";
  const keyword = snsModelFilter.trim().toLowerCase();
  const filtered = keyword
    ? discovered.filter((m) => m.toLowerCase().includes(keyword))
    : discovered;

  if (filtered.length === 0) {
    host.innerHTML = `<span class="sns-model-empty">无匹配模型</span>`;
    return;
  }

  for (const m of filtered.slice(0, 80)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `sns-model-pick${currentVal === m ? " is-picked" : ""}`;
    btn.textContent = m;
    btn.addEventListener("click", () => {
      modelEl.value = m;
      showSnsModelsPicker = false;
      snsConfigStatusText = `已选：${m}`;
      snsConfigStatusKind = "ok";
      haptic("selection");
      renderSettings();
    });
    host.appendChild(btn);
  }
}

function renderSettingsApiList() {
  const ul = document.getElementById("sns-profiles-list");
  if (!ul) return;
  ul.innerHTML = "";
  for (const pf of snsAIStore.profiles) {
    const isActive = pf.id === snsAIStore.activeProfileId;
    const li = document.createElement("li");
    li.className = `sys-profile-row${isActive ? " is-active" : ""}`;
    const subParts = [];
    if (pf.model) subParts.push(pf.model);
    if (pf.hasApiKey) subParts.push(pf.apiKeyMasked);
    else subParts.push("未填 Key");

    li.innerHTML = `
      <button type="button" class="sys-profile-main">
        <span class="sys-profile-name">
          ${escapeHtml(pf.name)}
          ${isActive ? `<span class="sys-profile-active-tag">当前</span>` : ""}
        </span>
        <span class="sys-profile-sub">${escapeHtml(subParts.join(" · "))}</span>
      </button>
      <button type="button" class="sys-profile-edit">编辑 ›</button>
    `;
    li.querySelector(".sys-profile-main").addEventListener("click", () => {
      aiClient.selectProfile(pf.id);
      haptic("selection");
      renderSettings();
    });
    li.querySelector(".sys-profile-edit").addEventListener("click", () => {
      snsEditingProfileId = pf.id;
      populateProfileFormFields(pf);
      showSnsModelsPicker = false;
      snsConfigStatusText = "";
      snsConfigStatusKind = "";
      settingsPage = "api-edit";
      haptic("selection");
      renderSettings();
    });
    ul.appendChild(li);
  }
}

function syncSettingsApiSection() {
  const apiBody = document.getElementById("sns-panel-api");
  if (!apiBody) return;

  const editing = getEditingAIProfile();
  const heading = document.getElementById("settings-edit-heading");
  const urlEl = document.getElementById("sns-cfg-url");
  const modelEl = document.getElementById("sns-cfg-model");
  const hintEl = document.getElementById("sns-cfg-key-hint");
  const noteEl = document.getElementById("sns-cfg-note");
  const testBtn = document.getElementById("btn-sns-test");
  const fetchBtn = document.getElementById("btn-sns-fetch-models");
  const delBtn = document.getElementById("btn-sns-delete-profile");

  if (heading) heading.textContent = snsEditingProfileId === null ? "新增接口" : (editing?.name || "编辑接口");

  apiBody.querySelectorAll(".sns-provider-tab").forEach((tab) => {
    tab.classList.toggle("is-active", tab.dataset.provider === snsDraftProvider);
  });

  if (urlEl) urlEl.placeholder = DEFAULT_PROVIDER_URLS[snsDraftProvider] || DEFAULT_PROVIDER_URLS.openai;
  if (modelEl) renderSnsModelPresets(modelEl);

  if (hintEl) {
    hintEl.textContent = editing?.hasApiKey ? `已存 ${editing.apiKeyMasked}` : "未填";
  }

  if (noteEl) {
    noteEl.className = `sns-cfg-note${snsConfigStatusKind ? ` is-${snsConfigStatusKind}` : ""}`;
    noteEl.textContent = snsConfigStatusText || "";
    noteEl.classList.toggle("is-hidden", !snsConfigStatusText);
  }

  if (fetchBtn) {
    fetchBtn.disabled = isSnsFetchingModels;
    fetchBtn.textContent = isSnsFetchingModels
      ? "检测中…"
      : (editing?.cachedModels?.length && !showSnsModelsPicker ? `选模型 (${editing.cachedModels.length})` : "检测可用模型");
  }
  if (testBtn) {
    testBtn.disabled = isSnsTesting;
    testBtn.textContent = isSnsTesting ? "测试中…" : "测试连接";
  }
  if (delBtn) {
    delBtn.classList.toggle("is-hidden", snsEditingProfileId === null || snsAIStore.profiles.length <= 1);
  }
}

function syncSnsLabUI() {
  const navSns = document.getElementById("nav-item-sns");
  const labBtn = document.getElementById("btn-sns-lab-toggle");
  const labSw = document.getElementById("sns-lab-switch");
  const labSub = document.getElementById("sns-labs-sub");
  if (navSns) navSns.classList.toggle("is-hidden", !isSnsLabEnabled);
  if (labBtn) labBtn.setAttribute("aria-checked", String(isSnsLabEnabled));
  if (labSw) labSw.classList.toggle("is-on", isSnsLabEnabled);
  if (labSub) labSub.classList.toggle("is-hidden", !isSnsLabEnabled);
}

function setSnsLabEnabled(enabled) {
  isSnsLabEnabled = Boolean(enabled);
  try {
    localStorage.setItem(SNS_LAB_STORAGE_KEY, isSnsLabEnabled ? "1" : "0");
  } catch {}
  if (!isSnsLabEnabled && settingsReturnView === "sns") {
    settingsReturnView = "status";
  }
  syncSnsLabUI();
}

function renderSettings() {
  const panes = {
    home: document.getElementById("settings-home"),
    "api-list": document.getElementById("settings-api-list"),
    "api-edit": document.getElementById("sns-panel-api"),
    sync: document.getElementById("settings-sync-pane"),
    ios: document.getElementById("settings-ios-pane"),
    backup: document.getElementById("settings-backup-pane")
  };
  for (const [key, el] of Object.entries(panes)) {
    if (el) el.classList.toggle("is-hidden", key !== settingsPage);
  }

  syncSnsLabUI();

  // Graphic-only status diamonds (zero filler micro-text)
  const active = getActiveAIProfile();
  const apiDot = document.getElementById("sys-api-dot");
  const isApiReady = Boolean(active?.hasApiKey && active?.model);
  if (apiDot) apiDot.classList.toggle("is-ready", isApiReady);

  const syncDot = document.getElementById("sys-sync-dot");
  const syncReady = isCloudSyncEnabled();
  if (syncDot) syncDot.classList.toggle("is-ready", syncReady);

  const iosBtn = document.getElementById("sys-go-ios");
  if (iosBtn) iosBtn.classList.toggle("is-hidden", !isNativeIOS());

  if (settingsPage === "sync") {
    const urlEl = document.getElementById("sync-cfg-url");
    const hintEl = document.getElementById("sync-cfg-key-hint");
    const noteEl = document.getElementById("sync-cfg-note");
    const nowBtn = document.getElementById("btn-sync-now");
    const clearBtn = document.getElementById("btn-sync-clear");
    const pairBtn = document.getElementById("btn-sync-pair");
    const savedUrl = isNativeIOS()
      ? (nativeSyncConfig.serverUrl || "")
      : (isWebCookieSyncActive ? window.location.origin : (syncMeta.serverUrl || ""));
    if (urlEl && !urlEl.value.trim() && savedUrl) urlEl.value = savedUrl;
    if (hintEl) hintEl.textContent = syncReady ? "已保存设备凭据" : "";
    if (noteEl) {
      let note = syncStatusText;
      if (!note && syncReady && syncMeta.lastSyncAt) {
        const dt = new Date(syncMeta.lastSyncAt);
        const hhmm = `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
        note = `最近同步 ${hhmm}（v${syncMeta.version}）`;
      }
      noteEl.textContent = note;
      noteEl.classList.toggle("is-ok", syncStatusKind === "ok");
      noteEl.classList.toggle("is-err", syncStatusKind === "err");
    }
    if (pairBtn) {
      pairBtn.disabled = isCloudPairing || isWebCookieSyncActive;
      pairBtn.classList.toggle("is-hidden", isWebCookieSyncActive);
    }
    if (urlEl) urlEl.disabled = isWebCookieSyncActive;
    const keyInputEl = document.getElementById("sync-cfg-key");
    if (keyInputEl) keyInputEl.disabled = isWebCookieSyncActive;
    if (nowBtn) nowBtn.classList.toggle("is-hidden", !syncReady);
    if (clearBtn) clearBtn.classList.toggle("is-hidden", !syncReady || isWebCookieSyncActive);
    return;
  }

  if (settingsPage === "api-list") {
    renderSettingsApiList();
    return;
  }
  if (settingsPage === "api-edit") {
    syncSettingsApiSection();
    return;
  }
  if (settingsPage === "ios") {
    const iosList = document.getElementById("settings-ios-list");
    if (!iosList) return;
    iosList.innerHTML = "";
    const rows = [
      {
        title: "苹果日历",
        sub: nativeCalendarStatus === "authorized" ? "已授权，自动读取当日课表" : "授权后同步系统日历",
        actionText: nativeCalendarStatus === "authorized" ? "刷新" : "连接",
        muted: nativeCalendarStatus === "authorized",
        onClick: () => {
          haptic("light");
          if (nativeCalendarStatus === "authorized") {
            fetchCalendarDay(viewingDateKey);
            showToast("已刷新苹果日历");
          } else {
            requestCalendarAndFetch(viewingDateKey);
          }
        }
      },
      {
        title: "苹果提醒事项",
        sub: nativeRemindersStatus === "authorized" ? "已双向同步 iCloud 提醒" : "授权后同步待办与收件箱",
        actionText: nativeRemindersStatus === "authorized" ? "刷新" : "连接",
        muted: nativeRemindersStatus === "authorized",
        onClick: () => {
          haptic("light");
          if (nativeRemindersStatus === "authorized") {
            fetchReminders(viewingDateKey);
            showToast("已刷新提醒事项");
          } else {
            requestRemindersAndFetch(viewingDateKey);
          }
        }
      },
      {
        title: "时段切换提醒",
        sub: nativeNotificationsStatus === "authorized" && nativeNotificationsCount > 0
          ? `每日 12:00 / 16:00 / 19:00（已开 ${nativeNotificationsCount} 项）`
          : "午饭、下午、晚上自动发通知",
        actionText: nativeNotificationsStatus === "authorized" && nativeNotificationsCount > 0 ? "关闭" : "开启",
        muted: nativeNotificationsStatus === "authorized" && nativeNotificationsCount > 0,
        onClick: () => {
          if (nativeNotificationsStatus === "authorized" && nativeNotificationsCount > 0) {
            haptic("light");
            clearNativeNotifications();
            showToast("已关闭时段通知");
          } else {
            haptic("medium");
            requestAndScheduleNotifications(buildSlotNotificationSchedule());
          }
        }
      }
    ];

    for (const r of rows) {
      const div = document.createElement("div");
      div.className = "settings-row";
      div.innerHTML = `
        <div class="settings-row-info">
          <span class="settings-row-title">${escapeHtml(r.title)}</span>
          <span class="settings-row-sub">${escapeHtml(r.sub)}</span>
        </div>
        <button type="button" class="settings-row-action${r.muted ? " is-muted" : ""}">${escapeHtml(r.actionText)}</button>
      `;
      div.querySelector("button").addEventListener("click", r.onClick);
      iosList.appendChild(div);
    }
  }
}

function openSettingsView(fromView = "status", initialPage = "home") {
  settingsReturnView = fromView || "status";
  settingsPage = initialPage;
  closeSnsOverlays();
  showSnsModelsPicker = false;
  const active = getActiveAIProfile();
  snsEditingProfileId = active?.id || null;
  populateProfileFormFields(active);
  snsConfigStatusText = "";
  snsConfigStatusKind = "";
  switchView("settings");
}

function getProposalBadgeLabel(p) {
  if (p.type === "openMap") return p.locationName || "地图";
  if (p.type === "openQuest") return "委托";
  if (p.type === "addQuestSubtask") return "+子项";
  return scheduleData?.slots?.find((s) => s.id === p.slotId)?.label || "今日";
}

function acceptSnsProposal(msgId, proposalId) {
  const activeThread = getActiveSnsThread();
  const msg = activeThread.messages.find((m) => m.id === msgId);
  const prop = msg?.proposals?.find((p) => p.id === proposalId);
  if (!prop) return;

  if (prop.type === "addSlotTask") {
    if (prop.accepted) return;
    const bjNow = getBeijingNow();
    viewingDateKey = bjNow.dateKey;
    const validSlots = new Set(scheduleData.slots.map((s) => s.id));
    const targetSlotId = validSlots.has(prop.slotId) ? prop.slotId : getDefaultTargetSlotId();
    addSlotItem(targetSlotId, {
      text: prop.title,
      locationId: prop.locationId || "",
      locationName: prop.locationName || "",
      stat: prop.stat || "",
      points: prop.stat ? (prop.points || 2) : 0
    });
    prop.accepted = true;
    const slotLabel = scheduleData.slots.find((s) => s.id === targetSlotId)?.label || "今天";
    const tStr = formatBeijingHHMM(bjNow);
    activeThread.messages.push(
      { id: `u-${Date.now().toString(36)}`, role: "user", content: `就「${prop.title}」吧`, time: tStr },
      { id: `a-${(Date.now() + 1).toString(36)}`, role: "assistant", content: `排进${slotLabel}了。`, proposals: [], time: tStr }
    );
    persistActiveSnsThread();
    haptic("medium");
    renderSns(true);
    return;
  }

  if (prop.type === "openMap") {
    const loc = getLocations().find(
      (l) => l.id === prop.locationId || l.name === prop.locationName
    );
    prop.accepted = true;
    persistActiveSnsThread();
    if (loc) {
      selectedLocationId = loc.id;
      selectedActivityId = getLocationActivities(loc.id)[0]?.id || null;
      isAddingLocationOpt = false;
      isManagingLocationOpts = false;
    }
    haptic("light");
    switchView("map");
    return;
  }

  if (prop.type === "addQuestSubtask") {
    if (prop.accepted) return;
    const targetQuest = getQuests().find((item) => item.id === prop.questId && item.status !== "archived")
      || getQuests().find((item) => item.status !== "archived");
    if (!targetQuest) {
      showToast("未找到进行中委托", "先去状态页新建一个委托");
      return;
    }
    if (!Array.isArray(targetQuest.subtasks)) targetQuest.subtasks = [];
    targetQuest.subtasks.push({
      id: `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      label: prop.title,
      current: 0,
      target: Math.max(1, Number(prop.target) || 1),
      unit: prop.unit || "项"
    });
    saveState();
    prop.accepted = true;
    const replyTime = formatBeijingHHMM(getBeijingNow());
    activeThread.messages.push({
      id: `a-sub-${Date.now().toString(36)}`,
      role: "assistant",
      content: `好，已经把「**${prop.title}**」加进「${targetQuest.title}」的子进度条里了，完成一点就可以去点 +1。`,
      proposals: [],
      time: replyTime
    });
    persistActiveSnsThread();
    haptic("medium");
    renderStatus();
    renderSns(true);
    return;
  }

  if (prop.type === "openQuest") {
    const q = getQuests().find((item) => item.id === prop.questId) || getQuests().find((item) => item.status !== "archived");
    prop.accepted = true;
    persistActiveSnsThread();
    haptic("light");
    if (q) {
      openQuestDetail(q.id);
    } else {
      switchView("status");
    }
  }
}

function buildReviewVisualPayload() {
  const recentMap = getRecent14DayStats();
  return {
    type: "review",
    stats: STAT_META.map((s) => ({
      id: s.id,
      label: s.label,
      gain: Number(recentMap[s.id] || 0)
    }))
  };
}

function renderSnsReviewVisualHtml(visual) {
  if (!visual || visual.type !== "review" || !Array.isArray(visual.stats)) return "";
  const values = visual.stats.map((s) => s.gain || 0);
  const maxVal = Math.max(8, ...values);
  const cx = 51;
  const cy = 46;
  const maxR = 32;
  const pt = (idx, r) => {
    const a = (-90 + idx * 72) * (Math.PI / 180);
    return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`;
  };
  const outer = STAT_META.map((_, i) => pt(i, maxR)).join(" ");
  const inner = STAT_META.map((_, i) => pt(i, maxR * 0.5)).join(" ");
  const dataPts = values.map((v, i) => pt(i, maxR * Math.max(0.22, v / maxVal))).join(" ");
  const spokes = STAT_META.map((_, i) => {
    const [x2, y2] = pt(i, maxR).split(",");
    return `<line x1="${cx}" y1="${cy}" x2="${x2}" y2="${y2}" stroke="#D6D6E0" stroke-width="1"/>`;
  }).join("");

  const barsHtml = visual.stats.map((s) => {
    const pct = Math.max(8, Math.round((s.gain / maxVal) * 100));
    return `
      <div class="sns-review-bar-row">
        ${solidIconSvg(STAT_ICON_PATHS[s.id] || STAT_ICON_PATHS.study)}
        <span class="sns-review-bar-track"><span class="sns-review-bar-fill" style="width:${pct}%"></span></span>
        <span class="sns-review-bar-val">+${s.gain}</span>
      </div>
    `;
  }).join("");

  return `
    <div class="sns-review-visual">
      <svg class="sns-mini-radar" viewBox="0 0 102 90" aria-label="近14天五维图形">
        <polygon points="${outer}" fill="none" stroke="#181820" stroke-width="1.5"/>
        <polygon points="${inner}" fill="none" stroke="#D6D6E0" stroke-width="1"/>
        ${spokes}
        <polygon points="${dataPts}" fill="#E60012" fill-opacity="0.88"/>
      </svg>
      <div class="sns-review-bars">${barsHtml}</div>
    </div>
  `;
}

function buildThinkingBlockEl(thinkingText, isLive, elapsedSec = "") {
  const wrap = document.createElement("div");
  wrap.className = `sns-thinking-wrap${isLive ? "" : " is-done"}`;
  const hasTrace = Boolean(String(thinkingText || "").trim());
  const labelText = isLive
    ? `THINKING…${elapsedSec ? ` ${elapsedSec}s` : ""}`
    : (hasTrace ? "思考过程 ›" : "");
  if (!labelText) return null;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "sns-thinking-toggle";
  btn.innerHTML = `
    <span class="sns-thinking-bars" aria-hidden="true"><i></i><i></i><i></i></span>
    <span class="sns-thinking-label">${escapeHtml(labelText)}</span>
  `;
  wrap.appendChild(btn);

  let bodyEl = null;
  if (hasTrace) {
    bodyEl = document.createElement("div");
    bodyEl.className = `sns-thinking-body${isLive ? "" : " is-hidden"}`;
    bodyEl.textContent = thinkingText;
    wrap.appendChild(bodyEl);
    btn.addEventListener("click", () => {
      bodyEl.classList.toggle("is-hidden");
    });
  }
  return wrap;
}

function buildAiTurnElement({ lines, time, isError, isThinking, showAvatar = true, proposals = [], msgId = "", extraChips = [], visual = null, isOffline = false, thinkingText = "", memoryEvents = [] }) {
  const turn = document.createElement("article");
  turn.className = "sns-turn sns-turn-ai";

  lines.forEach((line, idx) => {
    const first = idx === 0;
    const row = document.createElement("div");
    row.className = `sns-row-ai${first && showAvatar ? " has-tail" : ""}`;

    const avatarSlot = document.createElement("div");
    avatarSlot.className = "sns-avatar-slot";
    if (first && showAvatar) {
      const contact = getActiveContact();
      avatarSlot.innerHTML = `<img class="sns-avatar-img" src="${escapeHtml(getContactAvatarSrc(contact))}" alt="${escapeHtml(contact.name)}" decoding="async" />`;
    }

    const bubble = document.createElement("div");
    bubble.className = `sns-bubble-ai${isError ? " is-error" : ""}${isThinking ? " is-thinking" : ""}`;
    if (isError) {
      bubble.textContent = line;
    } else if (isThinking) {
      const tb = buildThinkingBlockEl(thinkingText, true, line);
      if (tb) bubble.appendChild(tb);
    } else {
      if (first && thinkingText) {
        const tb = buildThinkingBlockEl(thinkingText, false);
        if (tb) bubble.appendChild(tb);
      }
      const visualHtml = first && visual ? renderSnsReviewVisualHtml(visual) : "";
      const offlineHtml = idx === lines.length - 1 && isOffline ? `<span class="sns-offline-tag">离线预览</span>` : "";
      const contentHost = document.createElement("div");
      contentHost.className = "sns-bubble-md";
      contentHost.innerHTML = `${visualHtml}${renderSafeMarkdown(line)}${offlineHtml}`;
      bubble.appendChild(contentHost);
    }

    row.appendChild(avatarSlot);
    row.appendChild(bubble);
    turn.appendChild(row);
  });

  if (Array.isArray(memoryEvents) && memoryEvents.length > 0) {
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "sns-mem-pill";
    const firstMem = memoryEvents[0];
    const summary = memoryEvents.length === 1
      ? `${firstMem.op === "remove" ? "已移除记忆" : "已记住"} · ${firstMem.text.slice(0, 16)}`
      : `记忆已更新 · ${memoryEvents.length} 条`;
    pill.innerHTML = `<svg viewBox="0 0 256 256" aria-hidden="true"><path fill="currentColor" d="M184,32H72A16,16,0,0,0,56,48V224a8,8,0,0,0,12.24,6.78L128,193.43l59.77,37.35A8,8,0,0,0,200,224V48A16,16,0,0,0,184,32Z"/></svg><span>${escapeHtml(summary)} ›</span>`;
    pill.addEventListener("click", () => {
      haptic("selection");
      openSnsMemoryDrawer(true);
    });
    turn.appendChild(pill);
  }

  if (proposals.length > 0 || extraChips.length > 0) {
    const chipRow = document.createElement("div");
    chipRow.className = "sns-proposals";

    for (const p of proposals) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `sns-chip${p.accepted ? " is-accepted" : ""}`;
      btn.innerHTML = `<span><strong class="sns-chip-slot">${escapeHtml(getProposalBadgeLabel(p))}</strong>${escapeHtml(p.title)}</span>`;
      btn.addEventListener("click", () => acceptSnsProposal(msgId, p.id));
      chipRow.appendChild(btn);
    }

    for (const chip of extraChips) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sns-chip";
      if (chip.attr) btn.setAttribute(chip.attr, "");
      btn.innerHTML = `<span>${escapeHtml(chip.label)}</span>`;
      btn.addEventListener("click", chip.onClick);
      chipRow.appendChild(btn);
    }

    turn.appendChild(chipRow);
  }

  const rawQuoteSource = lines.join("\n").trim();
  const showQuoteAction = !isError && !isThinking && Boolean(rawQuoteSource) && Boolean(msgId);
  if (time || showQuoteAction) {
    const meta = document.createElement("div");
    meta.className = "sns-msg-meta";
    if (time) {
      const ts = document.createElement("span");
      ts.className = "sns-time-below";
      ts.textContent = time;
      meta.appendChild(ts);
    }
    if (showQuoteAction) {
      const qBtn = document.createElement("button");
      qBtn.type = "button";
      qBtn.className = "sns-quote-btn";
      qBtn.setAttribute("aria-label", "引用此消息");
      qBtn.innerHTML = `<svg viewBox="0 0 256 256" aria-hidden="true"><path fill="currentColor" d="M232,200a8,8,0,0,1-16,0,88.1,88.1,0,0,0-88-88H51.31l34.35,34.34a8,8,0,0,1-11.32,11.32l-48-48a8,8,0,0,1,0-11.32l48-48A8,8,0,0,1,85.66,61.66L51.31,96H128A104.11,104.11,0,0,1,232,200Z"/></svg><span>引用</span>`;
      qBtn.addEventListener("click", () => {
        addSnsPendingQuote({
          msgId,
          role: "assistant",
          senderName: getActiveContact().name,
          rawText: rawQuoteSource,
          bubbleEl: turn,
          focusInput: false
        });
      });
      meta.appendChild(qBtn);
    }
    turn.appendChild(meta);
  }

  return turn;
}

function updateLiveStreamDom() {
  const activeThread = getActiveSnsThread();
  if (!snsStreamState || snsStreamState.threadId !== activeThread.id) return;
  const list = document.getElementById("sns-messages");
  const liveTurn = list?.querySelector('[data-live-turn="1"]');
  if (!liveTurn) return;
  const bubble = liveTurn.querySelector(".sns-bubble-ai");
  if (!bubble) return;

  const visibleMd = stripHiddenTagsForStream(snsStreamState.rawContent);
  const elapsed = ((Date.now() - snsStreamState.startedAt) / 1000).toFixed(1);

  if (visibleMd) {
    bubble.classList.remove("is-thinking");
    let mdHost = bubble.querySelector(".sns-bubble-md");
    if (!mdHost) {
      bubble.innerHTML = "";
      if (snsStreamState.thinkingText) {
        const tb = buildThinkingBlockEl(snsStreamState.thinkingText, false);
        if (tb) bubble.appendChild(tb);
      }
      mdHost = document.createElement("div");
      mdHost.className = "sns-bubble-md";
      bubble.appendChild(mdHost);
    }
    mdHost.innerHTML = renderSafeMarkdown(visibleMd);
  } else {
    bubble.classList.add("is-thinking");
    const labelEl = bubble.querySelector(".sns-thinking-label");
    if (labelEl) labelEl.textContent = `THINKING… ${elapsed}s`;
    if (snsStreamState.thinkingText) {
      let bodyEl = bubble.querySelector(".sns-thinking-body");
      if (!bodyEl) {
        const wrap = bubble.querySelector(".sns-thinking-wrap");
        if (wrap) {
          bodyEl = document.createElement("div");
          bodyEl.className = "sns-thinking-body";
          wrap.appendChild(bodyEl);
        }
      }
      if (bodyEl) {
        bodyEl.textContent = snsStreamState.thinkingText;
        bodyEl.scrollTop = bodyEl.scrollHeight;
      }
    }
  }
  if (list) list.scrollTop = list.scrollHeight;
}

function renderSns(scrollToBottom = false) {
  const dot = document.getElementById("sns-online-dot");
  const sidebar = document.getElementById("sns-sidebar");
  const memDrawer = document.getElementById("sns-memory-drawer");
  const backdrop = document.getElementById("sns-backdrop");
  const list = document.getElementById("sns-messages");
  const sendBtn = document.getElementById("btn-sns-send");

  if (!list) return;

  const activeContact = getActiveContact();
  const topAvatar = document.getElementById("sns-top-avatar");
  const topName = document.getElementById("sns-top-name");
  const topSub = document.getElementById("sns-top-sub");
  const contactModal = document.getElementById("sns-contact-modal");
  if (topAvatar) {
    topAvatar.src = getContactAvatarSrc(activeContact);
    topAvatar.alt = activeContact.name;
  }
  if (topName) topName.textContent = activeContact.name;
  if (topSub) {
    topSub.textContent = activeContact.isNavi
      ? ""
      : (shortProjectLabel(activeContact.projectPath) || activeContact.model || "");
  }

  const activeProfile = getActiveAIProfile();
  const isReady = Boolean(activeProfile?.hasApiKey && activeProfile?.model);
  if (dot) dot.classList.toggle("is-ready", isReady);

  const hasOverlay = isSnsSidebarOpen || isSnsMemoryOpen || isSnsSideChatOpen || Boolean(snsContactModalMode);
  if (backdrop) backdrop.classList.toggle("is-hidden", !hasOverlay);
  if (sidebar) {
    sidebar.classList.toggle("is-open", isSnsSidebarOpen);
    sidebar.setAttribute("aria-hidden", String(!isSnsSidebarOpen));
    if (isSnsSidebarOpen) renderSnsThreadsDrawer();
  }
  if (memDrawer) {
    memDrawer.classList.toggle("is-open", isSnsMemoryOpen);
    memDrawer.setAttribute("aria-hidden", String(!isSnsMemoryOpen));
    if (isSnsMemoryOpen) renderSnsMemoryDrawer();
  }
  renderSnsSideChat(false);
  if (contactModal) {
    contactModal.classList.toggle("is-open", Boolean(snsContactModalMode));
    contactModal.setAttribute("aria-hidden", String(!snsContactModalMode));
  }
  if (sendBtn) {
    sendBtn.disabled = false;
    sendBtn.classList.toggle("is-stop", isSnsBusy);
    sendBtn.setAttribute("aria-label", isSnsBusy ? "停止" : "发送");
  }

  const snapshot = buildSnsContextSnapshot();
  const activeThread = getActiveSnsThread();
  const messages = activeThread.messages || [];
  list.innerHTML = "";

  if (messages.length === 0) {
    if (snsSyncingThreadId && activeThread.t3ThreadId === snsSyncingThreadId) {
      list.appendChild(buildAiTurnElement({
        lines: ["同步对话中…"],
        time: snapshot.timeHHMM,
        isThinking: true,
        showAvatar: true
      }));
    } else {
      const lines = activeContact.isNavi
        ? getNaviGreetingLines(snapshot)
        : [
          `${activeContact.name} · ${shortProjectLabel(activeContact.projectPath) || activeContact.subtitle || "项目"}`,
          `模型：${activeContact.model || "t3/default"}`
        ];
      const extraChips = [];
      if (!activeProfile?.hasApiKey) {
        lines.push("还没联网，去设置里填一下接口就能聊。");
        extraChips.push(
          {
            label: "去配接口 ›",
            onClick: () => openSettingsView("sns", "api-list")
          },
          ...(activeContact.isNavi ? [{
            label: "先看个参考排法",
            attr: "data-sns-run-demo",
            onClick: () => runSnsDemo("今天下午和晚上怎么排？我想把学习和打游戏都顾上。")
          }] : [])
        );
      } else if (!activeProfile?.model && !activeContact.model) {
        lines.push("Key 存好了，去设置里点一下检测模型就能开始。");
        extraChips.push({
          label: "去选模型 ›",
          onClick: () => openSettingsView("sns", "api-edit")
        });
      }
      list.appendChild(buildAiTurnElement({
        lines,
        time: snapshot.timeHHMM,
        showAvatar: true,
        extraChips
      }));
    }
  } else {
    let prevRole = "";
    for (const msg of messages) {
      if (msg.role === "user") {
        const turn = document.createElement("article");
        turn.className = "sns-turn sns-turn-user";
        const isNewSpeaker = prevRole !== "user";
        const msgQuotes = Array.isArray(msg.quotes) && msg.quotes.length > 0
          ? msg.quotes
          : (msg.quote?.text ? [msg.quote] : []);
        const quoteHtml = msgQuotes.map((q, idx) => `<div class="sns-bubble-quote"><span class="sns-bubble-quote-head">${msgQuotes.length > 1 ? `<span class="sns-bubble-quote-idx">${idx + 1}</span>` : ""}<span class="sns-bubble-quote-sender">${escapeHtml(q.senderName || "引用")}</span></span><span class="sns-bubble-quote-text">${escapeHtml(q.text)}</span>${q.comment ? `<div class="sns-bubble-quote-comment">${escapeHtml(q.comment)}</div>` : ""}</div>`).join("");
        const bodyHtml = msg.content ? `<span class="sns-bubble-user-body">${escapeHtml(msg.content)}</span>` : "";
        turn.innerHTML = `
          <div class="sns-row-user${isNewSpeaker ? " has-tail" : ""}">
            <div class="sns-bubble-user">${quoteHtml}${bodyHtml}</div>
          </div>
          <div class="sns-msg-meta">
            <button type="button" class="sns-quote-btn" aria-label="引用此消息"><svg viewBox="0 0 256 256" aria-hidden="true"><path fill="currentColor" d="M232,200a8,8,0,0,1-16,0,88.1,88.1,0,0,0-88-88H51.31l34.35,34.34a8,8,0,0,1-11.32,11.32l-48-48a8,8,0,0,1,0-11.32l48-48A8,8,0,0,1,85.66,61.66L51.31,96H128A104.11,104.11,0,0,1,232,200Z"/></svg><span>引用</span></button>
            ${msg.time ? `<span class="sns-time-below">${escapeHtml(msg.time)}</span>` : ""}
          </div>
        `;
        turn.querySelector(".sns-quote-btn")?.addEventListener("click", () => {
          addSnsPendingQuote({
            msgId: msg.id,
            role: "user",
            senderName: "我",
            rawText: msg.content,
            bubbleEl: turn,
            focusInput: false
          });
        });
        list.appendChild(turn);
      } else {
        const showAvatar = prevRole !== "assistant";
        list.appendChild(buildAiTurnElement({
          lines: splitBubbleLines(msg.content),
          time: msg.time || "",
          isError: Boolean(msg.isError),
          showAvatar,
          proposals: Array.isArray(msg.proposals) ? msg.proposals : [],
          msgId: msg.id,
          visual: msg.visual || null,
          isOffline: Boolean(msg.isOffline),
          thinkingText: msg.thinkingText || "",
          memoryEvents: Array.isArray(msg.memoryEvents) ? msg.memoryEvents : []
        }));
      }
      prevRole = msg.role;
    }
  }

  if (isSnsBusy && snsStreamState?.threadId === activeThread.id) {
    const elapsed = ((Date.now() - snsStreamState.startedAt) / 1000).toFixed(1);
    const liveTurn = buildAiTurnElement({
      lines: [elapsed],
      isThinking: true,
      thinkingText: snsStreamState?.thinkingText || "",
      showAvatar: messages[messages.length - 1]?.role !== "assistant"
    });
    liveTurn.dataset.liveTurn = "1";
    list.appendChild(liveTurn);
    if (snsStreamState?.rawContent) {
      updateLiveStreamDom();
    }
  } else if (activeThread.pendingRun) {
    list.appendChild(buildAsyncRunElement(activeThread));
  }

  if (scrollToBottom) {
    requestAnimationFrame(() => {
      list.scrollTop = list.scrollHeight;
    });
  }
  renderSnsModelTrigger();
  renderSnsSelectionPopover();
  renderSnsQuoteStack();
  ensureT3RunPolling();
}

function runSnsDemo(promptText, options = {}) {
  const bjNow = getBeijingNow();
  const timeStr = formatBeijingHHMM(bjNow);
  const snapshot = buildSnsContextSnapshot();
  const demo = buildLocalDemoResponse(options.apiContent || promptText, snapshot);
  const activeThread = getActiveSnsThread();

  activeThread.messages.push({
    id: `u-${Date.now().toString(36)}`,
    role: "user",
    content: promptText,
    time: timeStr
  });
  activeThread.messages.push({
    id: `a-${Date.now().toString(36)}`,
    role: "assistant",
    content: demo.reply,
    proposals: demo.proposals,
    visual: options.reviewVisual ? buildReviewVisualPayload() : null,
    isOffline: Boolean(demo.isOffline),
    time: timeStr
  });
  activeThread.digest = deriveThreadDigest(activeThread);
  persistActiveSnsThread();
  haptic("light");
  renderSns(true);
}

function stopSnsStreaming() {
  if (!isSnsBusy || !snsStreamState) return;
  try {
    snsStreamState.cancelFn?.();
  } catch {
    // Ignore cancel errors
  }
}

async function sendSnsMessage(rawText, options = {}) {
  const text = String(rawText || "").trim();
  const hasPendingQuotes = Array.isArray(snsPendingQuotes) && snsPendingQuotes.length > 0;
  if ((!text && !hasPendingQuotes) || isSnsBusy || isSnsDispatching) return;

  const activeProfile = getActiveAIProfile();
  if (!activeProfile?.hasApiKey) {
    runSnsDemo(text || "请看一下我引用的内容", options);
    return;
  }
  if (!activeProfile?.model) {
    openSettingsView("sns", "api-edit");
    snsConfigStatusText = "先点「检测可用模型」挑一个模型。";
    snsConfigStatusKind = "err";
    renderSettings();
    return;
  }

  const bjNow = getBeijingNow();
  const timeStr = formatBeijingHHMM(bjNow);
  const activeThread = getActiveSnsThread();
  const activeContact = getActiveContact();
  const activeQuotes = hasPendingQuotes
    ? snsPendingQuotes.map((q) => ({ senderName: q.senderName, text: q.text, comment: String(q.comment || "").trim() }))
    : [];
  snsPendingQuotes = [];
  snsSelectionDraft = null;
  closeSnsComposerPopovers();
  renderSnsSelectionBar();
  renderSnsQuoteStack();

  const userMsgId = `u-${Date.now().toString(36)}`;
  activeThread.messages.push({
    id: userMsgId,
    role: "user",
    content: text,
    ...(activeQuotes.length ? { quotes: activeQuotes } : {}),
    time: timeStr
  });
  persistActiveSnsThread();

  const snapshot = buildSnsContextSnapshot();
  const systemPrompt = activeContact.isNavi ? buildNaviSystemPrompt(snapshot) : "";
  const bounded = buildBoundedContextMessages(activeThread.messages);
  const outgoingUserText = formatQuotedOutgoingMessage(options.apiContent || text, activeQuotes);
  if (bounded.messages.length > 0 && (options.apiContent || activeQuotes.length > 0)) {
    bounded.messages[bounded.messages.length - 1] = {
      role: "user",
      content: outgoingUserText
    };
  }
  const useT3 = !activeContact.isNavi || canUseT3Bridge();
  let modelOverride;
  if (useT3) {
    if (activeContact.isNavi) {
      const cm = String(activeContact.model || "").trim();
      modelOverride = (cm && cm !== "t3/default")
        ? cm
        : (isT3ModelId(activeProfile?.model) ? undefined : (cm || undefined));
    } else {
      modelOverride = activeContact.model || "t3/default";
    }
  }
  const hasExistingMessages = activeThread.messages.length > 1;
  const wantNewT3Thread = !activeThread.t3ThreadId && !hasExistingMessages;

  // Option B: Async Fire-and-Return Dispatch for T3 bridge (0.2s enqueue, zero timeout, screen-lock resilient)
  if (useT3) {
    isSnsDispatching = true;
    activeThread.pendingRun = {
      runId: null,
      startedAt: Date.now(),
      status: "dispatching",
      waitingForInput: false,
      reviewVisual: Boolean(options.reviewVisual),
      pendingUserText: text,
      pendingUserQuotes: activeQuotes,
      pendingUserMsgId: userMsgId,
      userTime: timeStr,
      sawRun: false
    };
    activeThread.remoteStatus = "running";
    persistSnsThread(activeThread);
    haptic("light");
    renderSns(true);

    let res;
    try {
      res = await aiClient.dispatchT3Message({
        contactId: activeContact.id,
        ...(activeThread.t3ThreadId ? { threadId: activeThread.t3ThreadId } : {}),
        newThread: wantNewT3Thread,
        ...(modelOverride ? { model: modelOverride } : (isT3ModelId(activeProfile?.model) ? { model: activeProfile.model } : {})),
        ...(systemPrompt ? { systemPrompt } : {}),
        messages: bounded.messages,
        sessionId: activeThread.id
      });
    } finally {
      isSnsDispatching = false;
    }

    const stillExists = snsThreadStore.threads.some((t) => t.id === activeThread.id);
    if (!stillExists) {
      renderSns(false);
      return;
    }
    if (!res?.ok) {
      activeThread.pendingRun = null;
      activeThread.remoteStatus = "idle";
      activeThread.messages.push({
        id: `e-${Date.now().toString(36)}`,
        role: "assistant",
        content: res?.error || "派发失败，请检查 Mac 桥接服务。",
        proposals: [],
        isError: true,
        time: formatBeijingHHMM(getBeijingNow())
      });
      persistSnsThread(activeThread);
      haptic("warning");
      renderSns(snsThreadStore.activeThreadId === activeThread.id);
      return;
    }

    if (res.data?.threadId) {
      activeThread.t3ThreadId = res.data.threadId;
    }
    activeThread.pendingRun = {
      ...(activeThread.pendingRun || {}),
      runId: res.data?.runId || null,
      startedAt: activeThread.pendingRun?.startedAt || Date.now(),
      status: "running",
      waitingForInput: false,
      sawRun: false
    };
    activeThread.remoteStatus = "running";
    persistSnsThread(activeThread);
    if (snsThreadStore.activeThreadId === activeThread.id) {
      renderSns(true);
      ensureT3RunPolling(1200);
    }
    refreshRemoteThreadsForContact(activeContact.id);
    return;
  }

  isSnsBusy = true;
  snsStreamState = {
    threadId: activeThread.id,
    rawContent: "",
    thinkingText: "",
    startedAt: Date.now(),
    cancelFn: null,
    timerId: null
  };
  haptic("light");
  renderSns(true);

  snsStreamState.timerId = setInterval(() => {
    if (isSnsBusy && snsStreamState && !stripHiddenTagsForStream(snsStreamState.rawContent)) {
      updateLiveStreamDom();
    }
  }, 150);

  const streamHandle = aiClient.chatStream({
    systemPrompt,
    messages: bounded.messages,
    sessionId: activeThread.id,
    onDelta(contentDelta, thinkingDelta) {
      if (!snsStreamState) return;
      if (contentDelta) snsStreamState.rawContent += contentDelta;
      if (thinkingDelta) snsStreamState.thinkingText += thinkingDelta;
      updateLiveStreamDom();
    }
  });
  if (snsStreamState) snsStreamState.cancelFn = streamHandle.cancel;

  const res = await streamHandle.promise;

  const partialBeforeStop = snsStreamState ? stripHiddenTagsForStream(snsStreamState.rawContent).trim() : "";
  const partialThinking = snsStreamState ? snsStreamState.thinkingText.trim() : "";
  if (snsStreamState?.timerId) clearInterval(snsStreamState.timerId);
  snsStreamState = null;
  isSnsBusy = false;

  const replyTime = formatBeijingHHMM(getBeijingNow());
  const stillExists = snsThreadStore.threads.some((t) => t.id === activeThread.id);
  if (!stillExists) {
    renderSns(false);
    return;
  }
  if (res.threadId && !activeThread.t3ThreadId) {
    activeThread.t3ThreadId = res.threadId;
  }
  if (res.ok) {
    let appliedMemEvents = [];
    if (activeContact.isNavi && Array.isArray(res.memoryOps) && res.memoryOps.length > 0) {
      const { nextMemories, applied } = applyMemoryOps(getNaviMemories(), res.memoryOps, getBeijingNow().dateKey);
      if (applied.length > 0) {
        appState.naviMemories = nextMemories;
        appliedMemEvents = applied;
        saveState();
      }
    }
    activeThread.messages.push({
      id: `a-${Date.now().toString(36)}`,
      role: "assistant",
      content: res.reply,
      proposals: activeContact.isNavi ? (res.proposals || []) : [],
      visual: activeContact.isNavi && options.reviewVisual ? buildReviewVisualPayload() : null,
      thinkingText: res.thinkingText || partialThinking,
      memoryEvents: appliedMemEvents,
      time: replyTime
    });
    activeThread.digest = deriveThreadDigest(activeThread);
    haptic("medium");
    if (canUseT3Bridge()) refreshRemoteThreadsForContact(activeContact.id);
  } else if ((res.cancelled || res.timedOut) && partialBeforeStop) {
    activeThread.messages.push({
      id: `a-${Date.now().toString(36)}`,
      role: "assistant",
      content: partialBeforeStop,
      proposals: [],
      thinkingText: partialThinking,
      time: replyTime
    });
    activeThread.digest = deriveThreadDigest(activeThread);
    haptic("light");
  } else if (!res.cancelled) {
    activeThread.messages.push({
      id: `e-${Date.now().toString(36)}`,
      role: "assistant",
      content: res.error || "刚刚没连上，点左上侧栏检查下接口。",
      proposals: [],
      isError: true,
      time: replyTime
    });
    haptic("warning");
  }
  persistSnsThread(activeThread);
  renderSns(snsThreadStore.activeThreadId === activeThread.id);
}

function triggerNaviPhaseReview(focusTitle = "") {
  if (isSnsBusy) return;
  closeSnsOverlays();
  const current = getActiveSnsThread();
  if ((current.messages || []).length > 0) {
    startNewSnsThread();
  }
  switchView("sns");
  const displayText = focusTitle ? `刚攻克「${focusTitle}」，做一次阶段复盘` : "做一次阶段复盘";
  const apiContent = focusTitle
    ? `刚攻克完「${focusTitle}」，帮我结合近 7 天的行动足迹、五维变化、在学课程、个人目标和接下来的考试倒计时，做一次轻松有鼓励感的阶段复盘，并只给我 1~2 个低认知负荷的下一步建议。`
    : "帮我结合近 7 天的行动足迹、五维变化、在学课程、个人目标和接下来的考试倒计时，做一次本周阶段复盘，总结我做到了哪些推进，再只给 1~2 个低认知负荷的下一步建议。";
  sendSnsMessage(displayText, { apiContent, reviewVisual: true });
}

/* ==========================================================================
   NAVIGATION, CLOCK SYNC & EVENTS
   ========================================================================== */
function switchView(viewName) {
  const prevView = currentView;
  currentView = viewName;
  if (viewName !== "sns") {
    stopT3RunPolling();
    closeSnsComposerPopovers();
  } else if (!snsSkillsByContact[activeContactId] && canUseT3Bridge()) {
    ensureSkillsLoadedForContact(activeContactId);
  }
  if (viewName === "today") {
    syncDailyMissionFromBridge();
  }
  const appEl = document.getElementById("app");
  appEl?.classList.toggle("is-sns", viewName === "sns");
  appEl?.classList.toggle("is-map", viewName === "map");
  document.querySelectorAll(".view").forEach((el) => {
    const active = el.id === `view-${viewName}`;
    el.classList.toggle("is-active", active);
    if (active && prevView && prevView !== viewName && viewName !== "map") {
      el.classList.remove("is-entering");
      void el.offsetWidth;
      el.classList.add("is-entering");
      setTimeout(() => el.classList.remove("is-entering"), 220);
    } else if (!active) {
      el.classList.remove("is-entering");
    }
  });
  const navTarget = viewName === "quest" ? "status"
    : viewName === "palace" ? "today"
    : viewName === "settings" ? settingsReturnView
    : viewName;
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.view === navTarget);
  });
  renderActiveView();
}

function renderActiveView({ scrollSnsToBottom = true } = {}) {
  if (!scheduleData || !locationsData || !questsData) return;
  if (currentView === "today") renderToday();
  else if (currentView === "palace") renderPalaceView();
  else if (currentView === "map") renderMap();
  else if (currentView === "sns") renderSns(scrollSnsToBottom);
  else if (currentView === "status") renderStatus();
  else if (currentView === "quest") renderQuestDetail();
  else if (currentView === "settings") renderSettings();
}

function renderAll() {
  if (!scheduleData || !locationsData || !questsData) return;
  renderToday();
  if (currentView === "palace") renderPalaceView();
  if (currentView === "map") renderMap();
  if (currentView === "sns") renderSns(true);
  if (currentView === "status") renderStatus();
  if (currentView === "quest") renderQuestDetail();
  if (currentView === "settings") renderSettings();
}

function stepViewingDay(deltaDays) {
  haptic("selection");
  viewingDateKey = shiftDateKey(viewingDateKey, deltaDays);
  showPastSlots = false;
  inlineAddingSlotId = null;
  if (isNativeIOS() && nativeCalendarStatus === "authorized") fetchCalendarDay(viewingDateKey);
  if (isNativeIOS() && nativeRemindersStatus === "authorized") fetchReminders(viewingDateKey);
  renderToday();
  const stream = document.getElementById("slots-stream");
  if (stream) {
    const cls = deltaDays > 0 ? "is-day-next" : "is-day-prev";
    stream.classList.remove("is-day-next", "is-day-prev");
    void stream.offsetWidth;
    stream.classList.add(cls);
    setTimeout(() => stream.classList.remove(cls), 230);
  }
}

function attachSheetSwipeDismiss(sheetEl, onDismiss, { scrollSelector = null } = {}) {
  if (!sheetEl) return;
  let activeId = null;
  let startX = 0;
  let startY = 0;
  let lastY = 0;
  let lastTime = 0;
  let velY = 0;
  let dragging = false;

  const reset = () => {
    activeId = null;
    dragging = false;
    sheetEl.classList.remove("is-dragging");
    sheetEl.style.transform = "";
  };

  sheetEl.addEventListener("pointerdown", (ev) => {
    if (!sheetEl.classList.contains("is-open")) return;
    if (ev.button && ev.button !== 0) return;
    if (ev.target?.closest?.("input, textarea, select, button")) return;
    const scroller = scrollSelector ? sheetEl.querySelector(scrollSelector) : sheetEl;
    if (scroller && scroller.scrollTop > 2) return;
    activeId = ev.pointerId;
    startX = ev.clientX;
    startY = ev.clientY;
    lastY = ev.clientY;
    lastTime = performance.now();
    velY = 0;
    dragging = false;
  });

  sheetEl.addEventListener("pointermove", (ev) => {
    if (activeId === null || ev.pointerId !== activeId) return;
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    if (!dragging) {
      if (Math.hypot(dx, dy) < 9) return;
      if (dy <= 0 || Math.abs(dx) > dy * 0.9) {
        activeId = null;
        return;
      }
      dragging = true;
      sheetEl.classList.add("is-dragging");
      haptic("prepare");
    }
    const now = performance.now();
    const dt = Math.max(1, now - lastTime);
    velY = velY * 0.4 + ((ev.clientY - lastY) / dt) * 0.6;
    lastY = ev.clientY;
    lastTime = now;

    const offset = dy >= 0 ? dy : (dy / (1 + Math.abs(dy) / 40)) * 0.25;
    sheetEl.style.transform = `translate3d(0, ${Math.round(offset)}px, 0)`;
  });

  const finish = (ev) => {
    if (activeId === null || ev.pointerId !== activeId) return;
    const dy = ev.clientY - startY;
    const shouldDismiss = dragging && (dy > 84 || (dy > 28 && velY > 0.46));
    reset();
    if (shouldDismiss) {
      haptic("light");
      onDismiss();
    }
  };

  sheetEl.addEventListener("pointerup", finish);
  sheetEl.addEventListener("pointercancel", reset);
}

function attachEdgeSwipeBack(viewEl, onBack) {
  if (!viewEl) return;
  let touchId = null;
  let startX = 0;
  let startY = 0;
  let startTime = 0;

  viewEl.addEventListener("touchstart", (ev) => {
    if (!viewEl.classList.contains("is-active") || ev.touches.length !== 1) return;
    const t = ev.touches[0];
    if (t.clientX > 28) return;
    touchId = t.identifier;
    startX = t.clientX;
    startY = t.clientY;
    startTime = performance.now();
    haptic("prepare");
  }, { passive: true });

  viewEl.addEventListener("touchend", (ev) => {
    if (touchId === null) return;
    const t = [...ev.changedTouches].find((x) => x.identifier === touchId);
    touchId = null;
    if (!t) return;
    const dx = t.clientX - startX;
    const dy = Math.abs(t.clientY - startY);
    const dt = Math.max(1, performance.now() - startTime);
    if (dx > 62 && dy < 72 && (dx > 88 || dx / dt > 0.35)) {
      haptic("light");
      onBack();
    }
  }, { passive: true });

  viewEl.addEventListener("touchcancel", () => { touchId = null; }, { passive: true });
}

function attachTodayHorizontalSwipe(todayEl) {
  if (!todayEl) return;
  let touchId = null;
  let startX = 0;
  let startY = 0;
  let startTime = 0;

  todayEl.addEventListener("touchstart", (ev) => {
    if (!todayEl.classList.contains("is-active") || ev.touches.length !== 1) return;
    if (ev.target?.closest?.("input, textarea, select")) return;
    const t = ev.touches[0];
    if (t.clientX <= 24) return;
    touchId = t.identifier;
    startX = t.clientX;
    startY = t.clientY;
    startTime = performance.now();
  }, { passive: true });

  todayEl.addEventListener("touchend", (ev) => {
    if (touchId === null) return;
    const t = [...ev.changedTouches].find((x) => x.identifier === touchId);
    touchId = null;
    if (!t) return;
    const dx = t.clientX - startX;
    const dy = Math.abs(t.clientY - startY);
    const dt = Math.max(1, performance.now() - startTime);
    if (Math.abs(dx) > 64 && Math.abs(dx) > dy * 1.55 && dt < 650) {
      stepViewingDay(dx < 0 ? 1 : -1);
    }
  }, { passive: true });

  todayEl.addEventListener("touchcancel", () => { touchId = null; }, { passive: true });
}

function checkBeijingClockTick() {
  if (!scheduleData) return;
  const bjNow = getBeijingNow();
  const sig = `${bjNow.dateKey}-${getSlotIndexByHour(bjNow.hour)}`;
  if (sig !== lastClockSignature) {
    // If user was viewing the previous "today", automatically roll forward to new Beijing day
    if (lastClockSignature && viewingDateKey === lastClockSignature.slice(0, 10)) {
      viewingDateKey = bjNow.dateKey;
    }
    lastClockSignature = sig;
    renderAll();
  }
}

function bindEvents() {
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("selection");
      switchView(btn.dataset.view);
    });
  });

  document.getElementById("btn-prev-day").addEventListener("click", () => stepViewingDay(-1));
  document.getElementById("btn-next-day").addEventListener("click", () => stepViewingDay(1));

  // Global passive Taptic Engine pre-warmer on pointerdown so tactile feedback fires with zero latency
  let lastHapticPrepareAt = 0;
  document.addEventListener("pointerdown", (ev) => {
    if (!isNativeIOS()) return;
    if (!ev.target?.closest?.("button, a, .course-tile, .quest-row, .slot-item, .sys-menu-item")) return;
    const now = performance.now();
    if (now - lastHapticPrepareAt > 250) {
      lastHapticPrepareAt = now;
      haptic("prepare");
    }
  }, { passive: true });

  // P3R tactile gestures: thumb sheet drag-to-dismiss, Today swipe day-flip, and edge-swipe back
  attachTodayHorizontalSwipe(document.getElementById("view-today"));
  attachSheetSwipeDismiss(document.getElementById("location-sheet"), () => {
    selectedLocationId = null;
    selectedActivityId = null;
    isAddingLocationOpt = false;
    isManagingLocationOpts = false;
    isPickingSheetIcon = false;
    deleteLocationArmed = false;
    renderMap();
  });
  attachSheetSwipeDismiss(document.getElementById("unlock-sheet"), cancelUnlockLocationMode);
  attachSheetSwipeDismiss(document.getElementById("sns-sidechat-sheet"), closeSnsSideChat, {
    scrollSelector: "#sns-sidechat-messages"
  });
  attachSheetSwipeDismiss(document.getElementById("sns-contact-modal"), closeSnsOverlays, {
    scrollSelector: ".sns-modal-body"
  });
  attachEdgeSwipeBack(document.getElementById("view-settings"), () => {
    document.getElementById("btn-settings-back")?.click();
  });
  attachEdgeSwipeBack(document.getElementById("view-quest"), () => {
    document.getElementById("btn-quest-back")?.click();
  });
  attachEdgeSwipeBack(document.getElementById("view-palace"), () => {
    document.getElementById("btn-palace-back")?.click();
  });
  document.getElementById("btn-reset-day").addEventListener("click", () => {
    haptic("selection");
    viewingDateKey = getBeijingNow().dateKey;
    showPastSlots = false;
    inlineAddingSlotId = null;
    if (isNativeIOS() && nativeCalendarStatus === "authorized") fetchCalendarDay(viewingDateKey);
    if (isNativeIOS() && nativeRemindersStatus === "authorized") fetchReminders(viewingDateKey);
    renderToday();
  });

  // Map recenter, unlock mode, icon edit & delete
  document.getElementById("btn-map-recenter").addEventListener("click", () => {
    haptic("light");
    selectedLocationId = null;
    selectedActivityId = null;
    isAddingLocationOpt = false;
    isManagingLocationOpts = false;
    isPickingSheetIcon = false;
    deleteLocationArmed = false;
    renderMap();
    resetMapCamera(document.getElementById("map-canvas-wrap"));
  });
  document.getElementById("btn-map-unlock").addEventListener("click", startUnlockLocationMode);
  document.getElementById("btn-cancel-place").addEventListener("click", cancelUnlockLocationMode);
  document.getElementById("btn-cancel-unlock").addEventListener("click", cancelUnlockLocationMode);
  document.getElementById("unlock-sheet").addEventListener("submit", confirmUnlockLocation);
  document.querySelectorAll(".unlock-region-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      unlockRegion = btn.dataset.region === "around" ? "around" : "campus";
      haptic("selection");
      renderUnlockSheet();
    });
  });

  document.getElementById("btn-sheet-icon").addEventListener("click", () => {
    isPickingSheetIcon = !isPickingSheetIcon;
    if (isPickingSheetIcon) {
      isAddingLocationOpt = false;
      const loc = getLocations().find((l) => l.id === selectedLocationId);
      const hit = landmarksCatalog?.items?.find((it) => it.id === loc?.landmark);
      sheetIconCategory = hit?.category || landmarksCatalog?.categories?.[0]?.id || "food";
    }
    haptic("selection");
    renderLocationSheet();
  });
  document.getElementById("btn-close-sheet-icon").addEventListener("click", () => {
    isPickingSheetIcon = false;
    renderLocationSheet();
  });
  document.getElementById("btn-sheet-delete-loc").addEventListener("click", deleteSelectedLocation);
  document.getElementById("btn-go-action").addEventListener("click", commitLocationAction);

  document.getElementById("btn-sheet-add-opt").addEventListener("click", () => {
    isAddingLocationOpt = !isAddingLocationOpt;
    newOptStat = "";
    renderLocationSheet();
    if (isAddingLocationOpt) {
      document.getElementById("input-new-opt-name").focus();
    }
  });
  document.getElementById("btn-cancel-add-opt").addEventListener("click", () => {
    isAddingLocationOpt = false;
    renderLocationSheet();
  });
  document.getElementById("btn-sheet-manage").addEventListener("click", () => {
    isManagingLocationOpts = !isManagingLocationOpts;
    renderLocationSheet();
  });
  document.getElementById("sheet-add-form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (!selectedLocationId) return;
    const input = document.getElementById("input-new-opt-name");
    const name = input.value.trim();
    if (!name) return;

    const acts = getLocationActivities(selectedLocationId);
    const newItem = {
      id: `opt-${Date.now().toString(36)}`,
      name,
      stat: newOptStat,
      points: newOptStat ? 2 : 0
    };
    acts.push(newItem);
    selectedActivityId = newItem.id;
    input.value = "";
    newOptStat = "";
    isAddingLocationOpt = false;
    saveState();
    renderLocationSheet();
    showToast("已添加选项", name);
  });

  // Quest subpage controls
  document.getElementById("btn-toggle-archived").addEventListener("click", () => {
    showArchivedQuests = !showArchivedQuests;
    renderStatus();
  });
  document.getElementById("btn-new-course").addEventListener("click", () => openNewQuestEditor("course"));
  document.getElementById("btn-new-quest").addEventListener("click", () => openNewQuestEditor("goal"));
  document.querySelectorAll("#edit-quest-kind .quest-kind-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      editDraftKind = btn.dataset.kind === "course" ? "course" : "goal";
      syncQuestKindButtons();
    });
  });
  document.getElementById("btn-quest-back").addEventListener("click", () => {
    isEditingQuest = false;
    isCreatingQuest = false;
    deleteConfirmArmed = false;
    switchView("status");
  });
  document.getElementById("btn-quest-edit").addEventListener("click", () => {
    isEditingQuest = true;
    deleteConfirmArmed = false;
    renderQuestDetail();
  });
  document.getElementById("btn-cancel-edit").addEventListener("click", () => {
    if (isCreatingQuest) {
      isCreatingQuest = false;
      isEditingQuest = false;
      switchView("status");
    } else {
      isEditingQuest = false;
      renderQuestDetail();
    }
  });
  document.getElementById("btn-add-subtask").addEventListener("click", () => {
    document.getElementById("edit-subtasks-container").appendChild(
      createSubtaskEditRow({ label: "", current: 0, target: 10, unit: "个" })
    );
  });
  document.getElementById("quest-edit-mode").addEventListener("submit", saveQuestEditor);
  document.getElementById("btn-quest-archive").addEventListener("click", toggleArchiveActiveQuest);
  document.getElementById("btn-quest-delete").addEventListener("click", deleteActiveQuest);

  // Backup & reset
  document.getElementById("btn-export-json").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(appState, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `p5-phone-backup-${getBeijingNow().dateKey}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("已导出本地备份");
  });

  document.getElementById("input-import-json").addEventListener("change", async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      appState = { ...structuredClone(DEFAULT_STATE), ...parsed };
      saveState();
      renderAll();
      showToast("备份导入成功");
    } catch {
      showToast("备份文件格式有误");
    }
    ev.target.value = "";
  });

  // Unified Settings tiered navigation
  document.getElementById("btn-open-settings").addEventListener("click", () => {
    haptic("selection");
    openSettingsView("status", "home");
  });

  document.getElementById("btn-settings-back").addEventListener("click", () => {
    haptic("selection");
    if (settingsPage === "api-edit") {
      settingsPage = "api-list";
      showSnsModelsPicker = false;
      renderSettings();
      return;
    }
    if (settingsPage !== "home") {
      if (settingsReturnView === "sns" && settingsPage === "api-list") {
        switchView("sns");
        return;
      }
      settingsPage = "home";
      renderSettings();
      return;
    }
    switchView(settingsReturnView || "status");
  });

  document.getElementById("sys-go-api").addEventListener("click", () => {
    settingsPage = "api-list";
    haptic("selection");
    renderSettings();
  });

  document.getElementById("btn-sns-lab-toggle").addEventListener("click", () => {
    setSnsLabEnabled(!isSnsLabEnabled);
    haptic("selection");
    renderSettings();
  });

  document.getElementById("sys-go-sync").addEventListener("click", () => {
    settingsPage = "sync";
    syncStatusText = "";
    syncStatusKind = "";
    if (isNativeIOS()) requestSyncConfig();
    haptic("selection");
    renderSettings();
  });

  document.getElementById("settings-sync-pane").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (isCloudPairing) return;
    const urlEl = document.getElementById("sync-cfg-url");
    const keyEl = document.getElementById("sync-cfg-key");
    const serverUrl = String(urlEl?.value || "").trim().replace(/\/+$/, "");
    const phoneKey = String(keyEl?.value || "").trim();
    if (!serverUrl || !phoneKey) {
      syncStatusText = "请填写服务器地址和手机配对码";
      syncStatusKind = "err";
      renderSettings();
      return;
    }
    isCloudPairing = true;
    syncStatusText = "正在配对…";
    syncStatusKind = "";
    renderSettings();

    const res = await pairWithCloudServer(serverUrl, phoneKey);
    isCloudPairing = false;
    if (res?.ok) {
      if (keyEl) keyEl.value = "";
      // Reset synced version when pairing a server so existing local data merges safely
      syncMeta.version = 0;
      if (hasExistingLocalState) syncMeta.dirty = true;
      persistSyncMeta();
      syncStatusText = "配对成功，正在首次同步…";
      syncStatusKind = "ok";
      haptic("success");
      renderSettings();
      await syncWithCloud({ force: true, showFeedback: true });
    } else {
      syncStatusText = res?.error || "配对失败，请检查地址与配对码";
      syncStatusKind = "err";
      haptic("warning");
      renderSettings();
    }
  });

  document.getElementById("btn-sync-now").addEventListener("click", async () => {
    haptic("selection");
    await syncWithCloud({ force: true, showFeedback: true });
  });

  document.getElementById("btn-sync-clear").addEventListener("click", () => {
    if (isNativeIOS()) {
      clearNativeSync();
    } else {
      if (syncMeta.serverUrl && syncMeta.webToken) {
        fetch(`${syncMeta.serverUrl}/api/unpair`, {
          method: "POST",
          headers: { Authorization: `Bearer ${syncMeta.webToken}` }
        }).catch(() => {});
      }
      syncMeta.serverUrl = "";
      syncMeta.webToken = "";
    }
    hasBootSyncedNative = false;
    syncMeta.version = 0;
    syncMeta.lastSyncAt = 0;
    persistSyncMeta();
    syncStatusText = "已解除配对";
    syncStatusKind = "";
    haptic("light");
    renderSettings();
  });

  document.getElementById("sys-go-ios").addEventListener("click", () => {
    settingsPage = "ios";
    haptic("selection");
    renderSettings();
  });

  document.getElementById("sys-go-backup").addEventListener("click", () => {
    settingsPage = "backup";
    haptic("selection");
    renderSettings();
  });

  // SNS Full-Height Sidebar, Contacts, Add Friend Modal & Navi Memory Drawer events
  document.getElementById("btn-sns-drawer").addEventListener("click", () => {
    haptic("selection");
    openSnsSidebar();
  });

  document.getElementById("btn-sns-edit-active-contact").addEventListener("click", () => {
    haptic("selection");
    openSnsContactModal("edit", activeContactId);
  });

  document.getElementById("btn-sns-add-contact").addEventListener("click", () => {
    haptic("selection");
    openSnsContactModal("add");
  });

  document.getElementById("btn-close-sns-contact-modal").addEventListener("click", () => {
    snsContactModalMode = null;
    snsEditingContactId = null;
    renderSns();
  });

  document.getElementById("btn-sns-contact-cancel").addEventListener("click", () => {
    snsContactModalMode = null;
    snsEditingContactId = null;
    renderSns();
  });

  document.getElementById("btn-sns-contact-save").addEventListener("click", () => {
    saveSnsContactFromModal();
  });

  document.getElementById("btn-sns-contact-delete").addEventListener("click", () => {
    deleteSnsContactFromModal();
  });

  document.getElementById("btn-sns-folder-up").addEventListener("click", () => {
    if (!snsBrowserState.parentPath) return;
    const pathEl = document.getElementById("sns-contact-path");
    if (pathEl) pathEl.value = snsBrowserState.parentPath;
    loadSnsFolderBrowser(snsBrowserState.parentPath);
  });

  document.getElementById("btn-sns-folder-mkdir").addEventListener("click", async () => {
    const folderName = window.prompt("新建文件夹名称");
    if (!folderName || !folderName.trim()) return;
    const res = await aiClient.mkdirT3Fs(snsBrowserState.currentPath || "", folderName.trim());
    if (!res?.ok) {
      const statusEl = document.getElementById("sns-contact-modal-status");
      if (statusEl) {
        statusEl.textContent = res?.error || "创建失败";
        statusEl.classList.add("is-err");
      }
      return;
    }
    const pathEl = document.getElementById("sns-contact-path");
    if (pathEl && res.data?.path) pathEl.value = res.data.path;
    loadSnsFolderBrowser(res.data?.path || snsBrowserState.currentPath);
  });

  document.getElementById("btn-sns-memory").addEventListener("click", () => {
    haptic("selection");
    const c = getActiveContact();
    if (c.isNavi) {
      openSnsMemoryDrawer();
    } else {
      openSnsContactModal("edit", c.id);
    }
  });

  document.getElementById("btn-sns-open-memory").addEventListener("click", () => {
    haptic("selection");
    openSnsMemoryDrawer(true);
  });

  document.getElementById("btn-close-sns-memory").addEventListener("click", () => {
    haptic("light");
    closeSnsOverlays();
    renderSns();
  });

  document.getElementById("sns-backdrop").addEventListener("click", () => {
    closeSnsOverlays();
    renderSns();
  });

  document.getElementById("sns-memory-form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const inp = document.getElementById("input-sns-memory");
    const val = String(inp?.value || "").trim();
    if (!val) return;
    const { nextMemories, applied } = applyMemoryOps(getNaviMemories(), [{ op: "add", text: val }], getBeijingNow().dateKey);
    appState.naviMemories = nextMemories;
    saveState();
    inp.value = "";
    haptic("medium");
    if (applied.length) showToast("已记住", val.slice(0, 18));
    renderSns();
  });

  document.getElementById("btn-sns-open-settings").addEventListener("click", () => {
    haptic("selection");
    openSettingsView("sns", "api-list");
  });

  document.getElementById("btn-sns-review").addEventListener("click", () => {
    haptic("selection");
    triggerNaviPhaseReview();
  });

  document.getElementById("btn-sns-new-thread").addEventListener("click", startNewSnsThread);

  // Palace / Exam countdown queue events
  document.getElementById("btn-open-palace").addEventListener("click", () => {
    haptic("selection");
    openPalaceView();
  });

  document.getElementById("today-mission-brush").addEventListener("click", () => {
    haptic("selection");
    openPalaceView();
  });

  document.getElementById("btn-palace-back").addEventListener("click", () => {
    haptic("selection");
    switchView("today");
  });

  document.getElementById("palace-add-form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const titleInput = document.getElementById("input-palace-title");
    const dateInput = document.getElementById("input-palace-date");
    const title = String(titleInput.value || "").trim();
    const targetDate = String(dateInput.value || "").trim();
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) return;
    getPalaces().push({
      id: `palace-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      title,
      targetDate,
      status: "active",
      clearedAt: null
    });
    saveState();
    titleInput.value = "";
    haptic("medium");
    showToast("已加入倒计时", `${title} · ${targetDate}`);
    renderToday();
    renderPalaceView();
  });

  document.getElementById("btn-sns-add-profile").addEventListener("click", () => {
    snsEditingProfileId = null;
    populateProfileFormFields(null);
    showSnsModelsPicker = false;
    snsConfigStatusText = "";
    snsConfigStatusKind = "";
    settingsPage = "api-edit";
    haptic("selection");
    renderSettings();
    document.getElementById("sns-cfg-url")?.focus();
  });

  document.getElementById("sns-cfg-model").addEventListener("input", (ev) => {
    renderSnsModelPresets(ev.target);
  });

  document.getElementById("sns-model-filter").addEventListener("input", (ev) => {
    snsModelFilter = ev.target.value || "";
    renderSnsModelPresets(document.getElementById("sns-cfg-model"));
  });

  document.getElementById("input-navi-avatar").addEventListener("change", async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await cropAvatarFileToDataUrl(file);
      customNaviAvatar = dataUrl;
      localStorage.setItem(SNS_AVATAR_KEY, dataUrl);
      syncNaviAvatarImgs();
      haptic("success");
      showToast("Navi 头像已更换");
      renderSettings();
    } catch {
      snsConfigStatusText = "图片读取失败，换一张试试。";
      snsConfigStatusKind = "err";
      renderSettings();
    }
    ev.target.value = "";
  });

  document.querySelectorAll(".sns-provider-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const nextProvider = tab.dataset.provider === "gemini" ? "gemini" : "openai";
      if (nextProvider === snsDraftProvider) return;
      snsDraftProvider = nextProvider;
      const urlEl = document.getElementById("sns-cfg-url");
      if (urlEl && !urlEl.value.trim()) {
        urlEl.placeholder = DEFAULT_PROVIDER_URLS[nextProvider];
      }
      snsConfigStatusText = "";
      snsConfigStatusKind = "";
      syncSettingsApiSection();
    });
  });

  async function saveDraftProfileFromForm() {
    const nameVal = document.getElementById("sns-cfg-name").value.trim();
    const urlVal = document.getElementById("sns-cfg-url").value.trim();
    const modelVal = document.getElementById("sns-cfg-model").value.trim();
    const keyVal = document.getElementById("sns-cfg-key").value.trim();

    const res = await aiClient.saveProfile({
      ...(snsEditingProfileId ? { id: snsEditingProfileId } : {}),
      name: nameVal,
      provider: snsDraftProvider,
      baseUrl: urlVal,
      model: modelVal,
      apiKey: keyVal,
      activate: true
    });
    if (res?.ok) {
      if (res.savedId) snsEditingProfileId = res.savedId;
      else snsEditingProfileId = snsAIStore.activeProfileId;
      if (keyVal) document.getElementById("sns-cfg-key").value = "";
      const savedPf = getEditingAIProfile();
      if (savedPf && !nameVal) {
        const nameEl = document.getElementById("sns-cfg-name");
        if (nameEl) nameEl.value = savedPf.name;
      }
    }
    return res;
  }

  document.getElementById("sns-panel-api").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const res = await saveDraftProfileFromForm();
    if (res?.ok) {
      haptic("success");
      showToast("接口已保存", getEditingAIProfile()?.model || "");
      settingsPage = "api-list";
      showSnsModelsPicker = false;
    } else {
      snsConfigStatusText = res?.error || "保存失败，请检查地址格式。";
      snsConfigStatusKind = "err";
      haptic("warning");
    }
    renderSettings();
  });

  document.getElementById("btn-sns-fetch-models").addEventListener("click", async () => {
    if (isSnsFetchingModels) return;
    const editingNow = getEditingAIProfile();
    if (editingNow?.cachedModels?.length && !showSnsModelsPicker) {
      showSnsModelsPicker = true;
      haptic("selection");
      renderSettings();
      return;
    }
    const saved = await saveDraftProfileFromForm();
    if (!saved?.ok) {
      snsConfigStatusText = saved?.error || "请先填写地址与 Key";
      snsConfigStatusKind = "err";
      renderSettings();
      return;
    }

    const targetId = snsEditingProfileId || snsAIStore.activeProfileId;
    isSnsFetchingModels = true;
    snsConfigStatusText = "正在检测可用模型…";
    snsConfigStatusKind = "";
    renderSettings();

    const res = await aiClient.fetchModels(targetId);
    isSnsFetchingModels = false;
    if (res?.ok) {
      const count = (res.models || []).length;
      const modelEl = document.getElementById("sns-cfg-model");
      const updatedPf = getEditingAIProfile();
      if (modelEl && !modelEl.value.trim() && updatedPf?.model) {
        modelEl.value = updatedPf.model;
      }
      showSnsModelsPicker = count > 0;
      snsConfigStatusText = count > 0 ? `检测到 ${count} 个模型` : "未返回模型列表，请手动输入";
      snsConfigStatusKind = count > 0 ? "ok" : "";
      haptic("success");
    } else {
      snsConfigStatusText = res?.error || "检测失败，请核对地址和 Key";
      snsConfigStatusKind = "err";
      haptic("warning");
    }
    renderSettings();
  });

  document.getElementById("btn-sns-clear-key").addEventListener("click", async () => {
    if (!snsEditingProfileId) return;
    const res = await aiClient.saveProfile({
      id: snsEditingProfileId,
      name: document.getElementById("sns-cfg-name").value.trim(),
      provider: snsDraftProvider,
      baseUrl: document.getElementById("sns-cfg-url").value.trim(),
      model: document.getElementById("sns-cfg-model").value.trim(),
      clearApiKey: true,
      activate: true
    });
    if (res?.ok) {
      document.getElementById("sns-cfg-key").value = "";
      snsConfigStatusText = "已清除此接口的 Key。";
      snsConfigStatusKind = "";
      haptic("light");
      renderSettings();
    }
  });

  document.getElementById("btn-sns-delete-profile").addEventListener("click", async () => {
    if (!snsEditingProfileId || snsAIStore.profiles.length <= 1) return;
    const res = await aiClient.deleteProfile(snsEditingProfileId);
    if (res?.ok) {
      const nextActive = getActiveAIProfile();
      snsEditingProfileId = nextActive?.id || null;
      populateProfileFormFields(nextActive);
      settingsPage = "api-list";
      showSnsModelsPicker = false;
      haptic("light");
      showToast("已删除该接口");
      renderSettings();
    }
  });

  document.getElementById("btn-sns-test").addEventListener("click", async () => {
    if (isSnsTesting) return;
    const saved = await saveDraftProfileFromForm();
    if (!saved?.ok) {
      snsConfigStatusText = saved?.error || "请检查接口地址";
      snsConfigStatusKind = "err";
      renderSettings();
      return;
    }

    const targetId = snsEditingProfileId || snsAIStore.activeProfileId;
    isSnsTesting = true;
    snsConfigStatusText = "正在握手测试…";
    snsConfigStatusKind = "";
    renderSettings();

    const result = await aiClient.testConnection(targetId);
    isSnsTesting = false;
    if (result?.ok) {
      snsConfigStatusText = `连通 (${result.latencyMs ?? 0}ms · ${result.model || getEditingAIProfile()?.model || ""})`;
      snsConfigStatusKind = "ok";
      haptic("success");
    } else {
      snsConfigStatusText = result?.error || "连接失败，请核对地址、模型与 Key。";
      snsConfigStatusKind = "err";
      haptic("warning");
    }
    renderSettings();
  });

  const snsInputEl = document.getElementById("sns-input");
  if (snsInputEl) {
    snsInputEl.addEventListener("input", () => {
      autoResizeSnsInput(snsInputEl);
      updateSkillPickerFromInput(snsInputEl);
    });
    snsInputEl.addEventListener("click", () => {
      updateSkillPickerFromInput(snsInputEl);
    });
    snsInputEl.addEventListener("keydown", (ev) => {
      if (snsSkillPickerState && snsSkillPickerState.items.length > 0) {
        if (ev.key === "ArrowDown") {
          ev.preventDefault();
          snsSkillPickerState.selectedIdx = (snsSkillPickerState.selectedIdx + 1) % snsSkillPickerState.items.length;
          renderSnsSkillPopover();
          return;
        }
        if (ev.key === "ArrowUp") {
          ev.preventDefault();
          snsSkillPickerState.selectedIdx = (snsSkillPickerState.selectedIdx - 1 + snsSkillPickerState.items.length) % snsSkillPickerState.items.length;
          renderSnsSkillPopover();
          return;
        }
        if ((ev.key === "Enter" || ev.key === "Tab") && !ev.isComposing) {
          ev.preventDefault();
          applySelectedSkill(snsSkillPickerState.items[snsSkillPickerState.selectedIdx]);
          return;
        }
        if (ev.key === "Escape") {
          ev.preventDefault();
          closeSnsComposerPopovers();
          return;
        }
      }
      if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && !("ontouchstart" in window)) {
        ev.preventDefault();
        document.getElementById("sns-composer-form")?.requestSubmit();
      }
    });
  }

  document.getElementById("btn-sns-skill-trigger")?.addEventListener("click", () => {
    toggleSnsSkillPickerFromButton();
  });

  document.getElementById("btn-sns-model-switch")?.addEventListener("click", () => {
    haptic("selection");
    const nextOpen = !isSnsModelPopoverOpen;
    closeSnsComposerPopovers();
    isSnsModelPopoverOpen = nextOpen;
    renderSnsModelTrigger();
    renderSnsModelPopover();
    if (isSnsModelPopoverOpen && !snsContactsLoadedFromBridge && canUseT3Bridge()) {
      syncSnsContactsFromBridge().then(() => {
        if (isSnsModelPopoverOpen) renderSnsModelPopover();
      });
    }
  });

  const selQuoteBtn = document.getElementById("btn-sns-sel-quote");
  if (selQuoteBtn) {
    selQuoteBtn.addEventListener("pointerdown", (ev) => ev.preventDefault());
    selQuoteBtn.addEventListener("click", () => triggerSnsSelectionAction("quote"));
  }
  const selSideChatBtn = document.getElementById("btn-sns-sel-sidechat");
  if (selSideChatBtn) {
    selSideChatBtn.addEventListener("pointerdown", (ev) => ev.preventDefault());
    selSideChatBtn.addEventListener("click", () => triggerSnsSelectionAction("sidechat"));
  }

  onNativeEvent("snsSelectionAction", (payload) => {
    const act = payload?.action === "sidechat" ? "sidechat" : "quote";
    triggerSnsSelectionAction(act);
  });

  document.getElementById("btn-sns-anno-cancel")?.addEventListener("click", () => {
    haptic("light");
    closeSnsQuoteAnnoPopover();
  });
  document.getElementById("btn-sns-anno-remove")?.addEventListener("click", () => {
    removeSnsEditingQuote();
  });
  document.getElementById("btn-sns-anno-save")?.addEventListener("click", () => {
    commitSnsQuoteAnnotation({ sendNow: false });
  });
  document.getElementById("btn-sns-anno-send")?.addEventListener("click", () => {
    commitSnsQuoteAnnotation({ sendNow: true });
  });
  document.getElementById("sns-anno-input")?.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      closeSnsQuoteAnnoPopover();
      return;
    }
    if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey) && !ev.isComposing) {
      ev.preventDefault();
      commitSnsQuoteAnnotation({ sendNow: true });
      return;
    }
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && !("ontouchstart" in window)) {
      ev.preventDefault();
      commitSnsQuoteAnnotation({ sendNow: false });
    }
  });

  document.getElementById("btn-close-sns-sidechat")?.addEventListener("click", () => {
    haptic("light");
    closeSnsSideChat();
  });
  document.getElementById("btn-sns-sidechat-clear")?.addEventListener("click", () => {
    stopSnsSideChatStream();
    snsSideChatState.messages = [];
    haptic("light");
    renderSnsSideChat(false);
  });
  const sideChatInput = document.getElementById("sns-sidechat-input");
  if (sideChatInput) {
    sideChatInput.addEventListener("input", () => autoResizeSnsInput(sideChatInput));
    sideChatInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && !("ontouchstart" in window)) {
        ev.preventDefault();
        document.getElementById("sns-sidechat-form")?.requestSubmit();
      }
    });
  }
  document.getElementById("sns-sidechat-form")?.addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (snsSideChatState.busy) {
      stopSnsSideChatStream();
      renderSnsSideChat(false);
      return;
    }
    const inp = document.getElementById("sns-sidechat-input");
    const val = inp?.value.trim() || "";
    if (!val) return;
    inp.value = "";
    autoResizeSnsInput(inp);
    sendSnsSideChatMessage(val);
  });

  document.addEventListener("selectionchange", () => {
    if (currentView !== "sns") {
      syncNativeSelectionState(false);
      return;
    }
    if (snsSelectionTimer) clearTimeout(snsSelectionTimer);
    snsSelectionTimer = setTimeout(inspectSnsTextSelection, 60);
  });

  document.getElementById("sns-messages")?.addEventListener("scroll", () => {
    if (!isNativeIOS() && snsSelectionDraft) {
      document.getElementById("sns-selection-popover")?.classList.add("is-hidden");
    }
  }, { passive: true });

  document.getElementById("sns-messages")?.addEventListener("click", (ev) => {
    if (!ev.target.closest(".sns-quote-btn")) {
      closeSnsComposerPopovers();
    }
  });

  initSnsSwipeGestures();

  document.getElementById("sns-composer-form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (isSnsBusy) {
      stopSnsStreaming();
      return;
    }
    const input = document.getElementById("sns-input");
    const val = input.value.trim();
    if (!val && snsPendingQuotes.length === 0) return;
    input.value = "";
    autoResizeSnsInput(input);
    sendSnsMessage(val);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      checkBeijingClockTick();
      if (isCloudSyncEnabled()) syncWithCloud();
      syncDailyMissionFromBridge();
      if (currentView === "sns" && canUseT3Bridge()) {
        const th = getActiveSnsThread();
        if (th?.t3ThreadId && (th.pendingRun || th.remoteStatus === "running")) {
          pollActiveT3Run({ immediate: true });
        }
      }
    } else {
      stopT3RunPolling();
    }
  });
  window.addEventListener("focus", () => {
    if (currentView === "sns" && document.visibilityState === "visible" && canUseT3Bridge()) {
      const th = getActiveSnsThread();
      if (th?.t3ThreadId && (th.pendingRun || th.remoteStatus === "running")) {
        pollActiveT3Run({ immediate: true });
      }
    }
  });
  setInterval(() => {
    checkBeijingClockTick();
    if (document.visibilityState === "visible" && isCloudSyncEnabled()) {
      syncWithCloud();
    }
  }, 30000);
}

function applyHashRoute() {
  const hash = window.location.hash.replace(/^#/, "");
  if (hash.startsWith("map")) {
    const [, locId] = hash.split("/");
    if (locId) {
      selectedLocationId = locId;
      const acts = getLocationActivities(locId);
      selectedActivityId = acts[0]?.id || null;
    } else {
      selectedLocationId = null;
      selectedActivityId = null;
    }
    isAddingLocationOpt = false;
    isManagingLocationOpts = false;
    switchView("map");
  } else if (hash.startsWith("quest/")) {
    const [, qId, mode] = hash.split("/");
    activeQuestId = qId;
    isCreatingQuest = false;
    isEditingQuest = mode === "edit";
    deleteConfirmArmed = false;
    switchView("quest");
  } else if (hash === "sns") {
    if (!isSnsLabEnabled) {
      switchView("today");
    } else {
      switchView("sns");
    }
  } else if (hash === "settings") {
    openSettingsView("status");
  } else if (hash === "status") {
    switchView("status");
  } else {
    switchView("today");
  }
}

function handleNativeAction(payload) {
  const action = payload?.action;
  if (!action) return;

  if (action === "openMap" && payload.locationId) {
    const loc = getLocations().find((l) => l.id === payload.locationId);
    if (loc) {
      selectedLocationId = loc.id;
      const acts = getLocationActivities(loc.id);
      selectedActivityId = acts[0]?.id || null;
      isAddingLocationOpt = false;
      isManagingLocationOpts = false;
      haptic("light");
      switchView("map");
    }
  } else if (action === "addTask" && payload.text) {
    viewingDateKey = getBeijingNow().dateKey;
    const validSlots = new Set(scheduleData.slots.map((s) => s.id));
    const targetSlotId = validSlots.has(payload.slotId) ? payload.slotId : getDefaultTargetSlotId();
    addSlotItem(targetSlotId, { text: String(payload.text).trim() });
    haptic("medium");
    switchView("today");
    const slotLabel = scheduleData.slots.find((s) => s.id === targetSlotId)?.label || "今日";
    showToast(`已加入「${slotLabel}」`, String(payload.text).trim());
  } else if (action === "stepQuest" && payload.questId) {
    const quests = getQuests();
    const q = quests.find((item) => item.id === payload.questId || item.title.toLowerCase() === String(payload.questId).toLowerCase());
    if (q && Array.isArray(q.subtasks) && q.subtasks.length > 0) {
      const sub = payload.subtaskId
        ? q.subtasks.find((s) => s.id === payload.subtaskId || s.label.toLowerCase() === String(payload.subtaskId).toLowerCase()) || q.subtasks[0]
        : q.subtasks[0];
      activeQuestId = q.id;
      isCreatingQuest = false;
      isEditingQuest = false;
      deleteConfirmArmed = false;
      stepSubtask(q.id, sub.id, Number(payload.delta) || 1);
      switchView("quest");
    }
  } else if (action === "openToday") {
    viewingDateKey = getBeijingNow().dateKey;
    showPastSlots = false;
    inlineAddingSlotId = null;
    if (nativeCalendarStatus === "authorized") fetchCalendarDay(viewingDateKey);
    switchView("today");
  }
}

function attachNativeBridge() {
  if (!isNativeIOS()) return;

  onNativeEvent("calendarStatus", (payload) => {
    if (payload?.status) {
      nativeCalendarStatus = payload.status;
      renderToday();
      if (currentView === "settings") renderSettings();
    }
  });

  onNativeEvent("calendarEvents", (payload) => {
    if (payload?.status) nativeCalendarStatus = payload.status;
    if (payload?.dateKey && Array.isArray(payload.events)) {
      nativeCalendarByDate[payload.dateKey] = bucketNativeCalendarEvents(payload.events);
      if (payload.dateKey === viewingDateKey) renderToday();
    }
  });

  onNativeEvent("calendarCreated", (payload) => {
    if (payload?.ok) {
      haptic("success");
      showToast("已写入苹果日历", payload.title || "");
      if (nativeCalendarStatus === "authorized") fetchCalendarDay(viewingDateKey);
    } else {
      haptic("warning");
      showToast("写入日历失败", payload?.error || "");
    }
  });

  onNativeEvent("remindersStatus", (payload) => {
    if (payload?.status) {
      nativeRemindersStatus = payload.status;
      renderToday();
      if (currentView === "settings") renderSettings();
    }
  });

  onNativeEvent("remindersList", (payload) => {
    if (payload?.status) nativeRemindersStatus = payload.status;
    if (Array.isArray(payload?.items)) {
      nativeRemindersItems = payload.items;
      renderToday();
    }
  });

  onNativeEvent("reminderUpdated", (payload) => {
    if (!payload?.ok) {
      haptic("warning");
      showToast("同步提醒事项失败", payload?.error || "");
      if (nativeRemindersStatus === "authorized") fetchReminders(viewingDateKey);
    }
  });

  onNativeEvent("notificationsStatus", (payload) => {
    if (payload?.status) nativeNotificationsStatus = payload.status;
    if (typeof payload?.scheduledCount === "number") nativeNotificationsCount = payload.scheduledCount;
    renderToday();
    if (currentView === "settings") renderSettings();
  });

  onNativeEvent("notificationsScheduled", (payload) => {
    if (payload?.status) nativeNotificationsStatus = payload.status;
    if (typeof payload?.count === "number") nativeNotificationsCount = payload.count;
    if (payload?.ok) {
      haptic("success");
      showToast("已开启时段通知", `每天 ${payload.count} 次提醒`);
    } else {
      haptic("warning");
      showToast("通知未开启", payload?.error || "请在系统设置允许通知");
    }
    renderToday();
    if (currentView === "settings") renderSettings();
  });

  onNativeEvent("action", handleNativeAction);

  onNativeEvent("syncConfig", (payload) => {
    if (!payload || typeof payload !== "object") return;
    const wasConfigured = nativeSyncConfig.configured;
    nativeSyncConfig = {
      configured: Boolean(payload.configured),
      serverUrl: String(payload.serverUrl || ""),
      hasToken: Boolean(payload.hasToken),
      lastSyncAt: Number(payload.lastSyncAt || 0)
    };
    if (nativeSyncConfig.lastSyncAt) {
      syncMeta.lastSyncAt = nativeSyncConfig.lastSyncAt;
      persistSyncMeta();
    }
    if (currentView === "settings") renderSettings();
    // Trigger initial sync once on launch/first pair, never on every sync completion
    if (nativeSyncConfig.configured && (!wasConfigured || !hasBootSyncedNative) && scheduleData) {
      hasBootSyncedNative = true;
      scheduleCloudSync(250);
    }
  });

  onNativeEvent("syncPairResult", (payload) => {
    const reqId = payload?.requestId;
    const resolve = reqId ? pendingNativePairReqs.get(reqId) : null;
    if (resolve) {
      pendingNativePairReqs.delete(reqId);
      resolve(payload);
    }
  });

  onNativeEvent("syncResult", (payload) => {
    const reqId = payload?.requestId;
    const resolve = reqId ? pendingNativeSyncReqs.get(reqId) : null;
    if (resolve) {
      pendingNativeSyncReqs.delete(reqId);
      resolve(payload);
    }
  });

  onNativeEvent("appForeground", () => {
    checkBeijingClockTick();
    if (isCloudSyncEnabled()) syncWithCloud();
  });

  requestCalendarStatus();
  requestRemindersStatus();
  requestNotificationsStatus();
  requestSyncConfig();
  pushNativeStateMirror();
  notifyReady();
}

function scheduleCloudSync(delayMs = 1200) {
  if (!isCloudSyncEnabled()) return;
  if (syncDebounceTimer) clearTimeout(syncDebounceTimer);
  syncDebounceTimer = setTimeout(() => {
    syncDebounceTimer = null;
    syncWithCloud();
  }, delayMs);
}

function pairWithCloudServer(serverUrl, phoneKey) {
  if (isNativeIOS()) {
    const requestId = `sp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    return new Promise((resolve) => {
      pendingNativePairReqs.set(requestId, resolve);
      pairNativeSync({ requestId, serverUrl, phoneKey });
      setTimeout(() => {
        if (pendingNativePairReqs.has(requestId)) {
          pendingNativePairReqs.delete(requestId);
          resolve({ ok: false, error: "配对超时，请检查网络" });
        }
      }, 22000);
    });
  }

  return fetch(`${serverUrl}/api/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phoneKey, deviceName: "Web" })
  })
    .then(async (res) => {
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.deviceToken) {
        return { ok: false, error: data?.error || `配对失败 (HTTP ${res.status})` };
      }
      syncMeta.serverUrl = serverUrl;
      syncMeta.webToken = data.deviceToken;
      persistSyncMeta();
      return { ok: true };
    })
    .catch(() => ({ ok: false, error: "无法连接服务器（网页端跨域会被拦截，请改用同源 /navi.html 或 iOS 原生 App）" }));
}

function applyInboxMessages(inbox) {
  if (!Array.isArray(inbox) || inbox.length === 0) return [];
  const acked = [];
  let addedAny = false;
  const activeThread = getActiveSnsThread();

  for (const ev of inbox) {
    if (!ev?.id || !ev?.message) continue;
    const msgId = `mcp-${ev.id}`;
    const seen = snsThreadStore.threads.some((th) => (th.messages || []).some((m) => m.id === msgId));
    if (!seen) {
      const proposals = ev.title
        ? [{ id: msgId, type: "addSlotTask", title: ev.title, slotId: ev.slotId || "afternoon", date: ev.date || "" }]
        : [];
      activeThread.messages.push({
        id: msgId,
        fromMcp: true,
        role: "assistant",
        content: ev.message,
        time: `MCP · ${formatBeijingHHMM(getBeijingNow())}`,
        proposals
      });
      addedAny = true;
    }
    acked.push(ev.id);
  }

  if (addedAny) {
    persistActiveSnsThread();
    if (currentView === "sns") renderSns(true);
    else showToast("Navi · SNS 有新消息");
  }
  return acked;
}

function applySyncedServerState(serverState, serverVersion, { skipRender = false } = {}) {
  if (!serverState || typeof serverState !== "object") return;
  appState = {
    ...structuredClone(DEFAULT_STATE),
    stats: { ...DEFAULT_STATE.stats, ...(serverState.stats || {}) },
    visits: { ...DEFAULT_STATE.visits, ...(serverState.visits || {}) },
    locations: Array.isArray(serverState.locations) ? serverState.locations : appState.locations,
    locationActivities: serverState.locationActivities || appState.locationActivities,
    quests: Array.isArray(serverState.quests) ? serverState.quests : appState.quests,
    palaces: Array.isArray(serverState.palaces) ? serverState.palaces : appState.palaces,
    naviMemories: Array.isArray(serverState.naviMemories) ? serverState.naviMemories : [],
    days: serverState.days && typeof serverState.days === "object" ? serverState.days : {},
    logs: Array.isArray(serverState.logs) ? serverState.logs : []
  };
  syncMeta.version = Number(serverVersion) || 0;
  syncMeta.dirty = false;
  syncMeta.lastSyncAt = Date.now();
  hasExistingLocalState = true;
  hasSyncedStateOnce = true;
  persistSyncMeta();
  saveState({ fromSync: true });
  if (skipRender) return;

  // Render only the active view cleanly and preserve scroll position so background sync never causes flicker/jumps
  const activeViewEl = document.getElementById(`view-${currentView}`);
  const prevScrollTop = activeViewEl ? activeViewEl.scrollTop : 0;
  if (currentView === "today") renderToday();
  else if (currentView === "palace") renderPalaceView();
  else if (currentView === "map") renderMap();
  else if (currentView === "sns") renderSns(false);
  else if (currentView === "status") renderStatus();
  else if (currentView === "quest") renderQuestDetail();
  else if (currentView === "settings") renderSettings();
  if (activeViewEl && currentView !== "sns") {
    activeViewEl.scrollTop = prevScrollTop;
  }
}

async function syncWithCloud({ force = false, showFeedback = false } = {}) {
  if (!isCloudSyncEnabled()) return;
  if (isCloudSyncing) {
    if (force) syncQueued = true;
    return;
  }
  if (isSnsBusy) return;
  if (!scheduleData) return;

  isCloudSyncing = true;
  const reqSeq = ++syncReqSeq;
  if (currentView === "settings" && settingsPage === "sync") renderSettings();

  const sentEditSeq = localEditSeq;
  // On first-ever sync for an upgraded client with existing local data, mark dirty so server merges instead of wiping
  const firstSyncPreserveLocal = syncMeta.version === 0 && hasExistingLocalState;
  const effectiveDirty = syncMeta.dirty || firstSyncPreserveLocal;
  const shouldPushState = effectiveDirty || syncMeta.version === 0;
  const payload = {
    clientVersion: syncMeta.version,
    dirty: effectiveDirty,
    ...(shouldPushState ? { state: appState } : {}),
    ...(isPrivateScheduleLoaded && scheduleData ? {
      scheduleTemplate: {
        schemaVersion: scheduleData.schemaVersion || 2,
        timezone: scheduleData.timezone || "Asia/Shanghai",
        isPrivate: true,
        slots: scheduleData.slots || [],
        weeklyTemplate: scheduleData.weeklyTemplate || {}
      }
    } : {}),
    ackInboxIds: pendingAckInboxIds.slice(0, 30)
  };

  try {
    let res;
    if (isNativeIOS()) {
      const requestId = `sr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      res = await new Promise((resolve) => {
        pendingNativeSyncReqs.set(requestId, resolve);
        runNativeSync({ requestId, ...payload });
        setTimeout(() => {
          if (pendingNativeSyncReqs.has(requestId)) {
            pendingNativeSyncReqs.delete(requestId);
            resolve({ ok: false, error: "云同步超时" });
          }
        }, 28000);
      });
    } else {
      const endpoint = isWebCookieSyncActive
        ? "/api/sync"
        : `${syncMeta.serverUrl}/api/sync`;
      const headers = { "Content-Type": "application/json", "X-P5-Navi": "1" };
      if (!isWebCookieSyncActive && syncMeta.webToken) {
        headers.Authorization = `Bearer ${syncMeta.webToken}`;
      }
      const httpRes = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000)
      });
      if (httpRes.status === 401) {
        res = { ok: false, error: "配对已失效，请重新配对" };
      } else {
        res = await httpRes.json().catch(() => ({ ok: false, error: `同步失败 (${httpRes.status})` }));
      }
    }

    if (reqSeq !== syncReqSeq) return;
    if (res?.ok) {
      pendingAckInboxIds = [];
      if (res.dailyMission) {
        applyCloudDailyMission(res.dailyMission);
      }
      if (localEditSeq !== sentEditSeq) {
        // User edited locally while sync was in-flight; keep local changes dirty and re-sync to merge
        syncMeta.lastSyncAt = Date.now();
        persistSyncMeta();
        scheduleCloudSync(350);
      } else if (res.state) {
        const nextVer = Number(res.version) || 0;
        const versionUnchanged = hasSyncedStateOnce && !effectiveDirty && nextVer === syncMeta.version;
        if (versionUnchanged) {
          syncMeta.lastSyncAt = Date.now();
          persistSyncMeta();
        } else {
          // If client just pushed its own state cleanly (mode === "pushed"), local DOM is already up to date
          applySyncedServerState(res.state, nextVer, { skipRender: res.mode === "pushed" && hasSyncedStateOnce });
        }
      } else {
        syncMeta.dirty = false;
        syncMeta.lastSyncAt = Date.now();
        persistSyncMeta();
      }
      const newlyAcked = applyInboxMessages(res.inbox);
      if (newlyAcked.length > 0) {
        pendingAckInboxIds = newlyAcked;
        scheduleCloudSync(400);
      }
      syncStatusText = `已同步（v${syncMeta.version}）`;
      syncStatusKind = "ok";
      if (showFeedback) {
        haptic("success");
        showToast("云同步完成", `v${syncMeta.version}`);
      }
    } else if (!res?.skipped) {
      syncStatusText = res?.error || "同步失败";
      syncStatusKind = "err";
      if (showFeedback) {
        haptic("warning");
        showToast("云同步失败", syncStatusText);
      }
    }
  } catch (err) {
    syncStatusText = err?.message || "同步中断";
    syncStatusKind = "err";
    if (showFeedback) showToast("云同步失败", syncStatusText);
  } finally {
    isCloudSyncing = false;
    if (currentView === "settings") renderSettings();
    if (syncQueued) {
      syncQueued = false;
      scheduleCloudSync(250);
    }
  }
}

async function init() {
  aiClient = createAIClient({
    onStoreUpdate(store) {
      const prevProfileId = snsAIStore?.activeProfileId;
      snsAIStore = store;
      if (prevProfileId && prevProfileId !== store.activeProfileId) {
        snsContactsLoadedFromBridge = false;
      }
      if (snsEditingProfileId !== null && !store.profiles.some((p) => p.id === snsEditingProfileId)) {
        snsEditingProfileId = store.activeProfileId;
      }
      if (currentView === "sns") renderSns();
      if (currentView === "settings") renderSettings();
      syncDailyMissionFromBridge();
    }
  });
  bindEvents();
  const fetchScheduleJson = async () => {
    try {
      const localRes = await fetch("./data/schedule.local.json");
      if (localRes.ok) {
        isPrivateScheduleLoaded = true;
        return await localRes.json();
      }
    } catch {
      // Fall back to public example schedule
    }
    isPrivateScheduleLoaded = false;
    const pubRes = await fetch("./data/schedule.json");
    return await pubRes.json();
  };
  const [schedJson, locRes, questsRes, catalogRes, avatarsRes] = await Promise.all([
    fetchScheduleJson(),
    fetch("./data/locations.json"),
    fetch("./data/quests.json"),
    fetch("./data/landmarks-catalog.json"),
    fetch("./data/avatars-catalog.json").catch(() => null)
  ]);
  scheduleData = schedJson;
  locationsData = await locRes.json();
  questsData = await questsRes.json();
  landmarksCatalog = await catalogRes.json();
  if (avatarsRes?.ok) {
    try {
      const avJson = await avatarsRes.json();
      avatarsCatalog = Array.isArray(avJson?.items) ? avJson.items : [];
    } catch {}
  }
  landmarkSizesMap = Object.fromEntries(
    (landmarksCatalog?.items || []).map((it) => [it.id, { w: it.w, h: it.h }])
  );

  const params = new URLSearchParams(window.location.search);
  if (params.has("hour")) {
    mockHourOverride = Number(params.get("hour"));
  }
  if (params.has("weather")) {
    mockWeatherOverride = params.get("weather");
  }
  loadCachedWeather();
  const bjNow = getBeijingNow();
  viewingDateKey = params.get("date") && /^\d{4}-\d{2}-\d{2}$/.test(params.get("date"))
    ? params.get("date")
    : bjNow.dateKey;
  lastClockSignature = `${bjNow.dateKey}-${getSlotIndexByHour(bjNow.hour)}`;

  ensureLocationActivities();
  syncSnsLabUI();
  window.addEventListener("hashchange", applyHashRoute);
  applyHashRoute();
  syncNaviAvatarImgs();
  attachNativeBridge();
  aiClient.initConfig();
  refreshChangshaWeather();

  // Paired Web /navi.html same-origin SQLite sync (replaces legacy 15s polling)
  if (!isNativeIOS() && (location.hostname === "127.0.0.1" || location.hostname === "localhost" || location.protocol === "https:") && location.pathname === "/navi.html") {
    isWebCookieSyncActive = true;
    syncWithCloud();
    setInterval(() => {
      if (document.visibilityState === "visible") syncWithCloud();
    }, 3500);
    return;
  }

  if (!isNativeIOS() && isCloudSyncEnabled()) {
    syncWithCloud();
  }

  const canUseSW = "serviceWorker" in navigator && (
    window.location.protocol === "https:" ||
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1"
  );
  if (canUseSW) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

init();
