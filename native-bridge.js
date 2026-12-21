const listeners = new Map();
const pendingEvents = new Map();

function bridgeHandler() {
  return typeof window === "undefined" ? undefined : window.webkit?.messageHandlers?.p5Bridge;
}

function post(type, fields) {
  const bridge = bridgeHandler();
  if (typeof bridge?.postMessage === "function") {
    bridge.postMessage({ ...fields, type });
  }
}

function onNativeMessage(payload) {
  const type = payload?.type;
  if (typeof type !== "string") return;

  const handlers = listeners.get(type);
  if (!handlers?.size) {
    if (!pendingEvents.has(type)) pendingEvents.set(type, []);
    pendingEvents.get(type).push(payload);
    return;
  }

  for (const handler of [...handlers]) handler(payload);
}

if (typeof window !== "undefined") {
  window.__P5_NATIVE__ = { onNativeMessage };
}

export function isNativeIOS() {
  return typeof bridgeHandler()?.postMessage === "function";
}

export function haptic(style) {
  post("haptic", { style });
}

export function setNativeSnsSelectionState(active) {
  post("sns.selectionState", { active: Boolean(active) });
}

export function notifyReady() {
  post("ready");
}

export function requestCalendarStatus() {
  post("calendar.status");
}

export function requestCalendarAndFetch(dateKey) {
  post("calendar.requestAndFetch", { dateKey });
}

export function fetchCalendarDay(dateKey) {
  post("calendar.fetch", { dateKey });
}

export function createNativeCalendarEvent(payload) {
  post("calendar.createEvent", payload);
}

export function requestRemindersStatus() {
  post("reminders.status");
}

export function requestRemindersAndFetch(dateKey) {
  post("reminders.requestAndFetch", { dateKey });
}

export function fetchReminders(dateKey) {
  post("reminders.fetch", { dateKey });
}

export function setNativeReminderCompleted(id, completed) {
  post("reminders.complete", { id, completed });
}

export function createNativeReminder(payload) {
  post("reminders.create", payload);
}

export function requestNotificationsStatus() {
  post("notifications.status");
}

export function requestAndScheduleNotifications(items) {
  post("notifications.requestAndSchedule", { items });
}

export function clearNativeNotifications() {
  post("notifications.clear");
}

export function syncStateMirror(summary) {
  post("state.sync", summary);
}

export function requestAIConfig() {
  post("ai.config.get");
}

export function saveNativeAIConfig(config) {
  post("ai.config.save", config);
}

export function selectNativeAIProfile(id) {
  post("ai.config.select", { id });
}

export function deleteNativeAIProfile(id) {
  post("ai.config.delete", { id });
}

export function fetchNativeAIModels(requestId, profileId) {
  post("ai.models.fetch", { requestId, ...(profileId ? { profileId } : {}) });
}

export function testNativeAIConnection(requestId, profileId) {
  post("ai.test", { requestId, ...(profileId ? { profileId } : {}) });
}

export function sendNativeAIChat(payload) {
  post("ai.chat", payload);
}

export function sendNativeAIChatStream(payload) {
  post("ai.chat.stream", payload);
}

export function cancelNativeAIChat(requestId) {
  post("ai.chat.cancel", { requestId });
}

export function sendNativeBridgeRequest(payload) {
  post("ai.bridge.request", payload);
}

export function requestSyncConfig() {
  post("sync.config.get");
}

export function pairNativeSync(payload) {
  post("sync.pair", payload);
}

export function clearNativeSync() {
  post("sync.clear");
}

export function runNativeSync(payload) {
  post("sync.run", payload);
}

export function openExternalUrl(url) {
  post("openUrl", { url });
}

export function onNativeEvent(type, handler) {
  if (typeof handler !== "function") return () => {};

  if (!listeners.has(type)) listeners.set(type, new Set());
  const handlers = listeners.get(type);
  handlers.add(handler);

  const pending = pendingEvents.get(type) ?? [];
  pendingEvents.delete(type);
  for (const event of pending) handler(event);

  return () => {
    handlers.delete(handler);
    if (!handlers.size && listeners.get(type) === handlers) listeners.delete(type);
  };
}
