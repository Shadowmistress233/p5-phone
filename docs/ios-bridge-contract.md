# P5 Phone — Native Swift ↔ WebView Bridge Contract (V3)

## 1. Local Asset Serving (Zero CORS, Zero Local Server)
- Native iOS shell registers a `WKURLSchemeHandler` for scheme `p5app`.
- Main page loads `p5app://local/index.html`.
- Relative fetches (`./data/*.json`, `./assets/*`, `./app.js`, etc.) resolve directly from the bundled `WebApp/` folder with proper MIME types.
- External links (`https://`, `http://`, `baidumap://`, `maps://`) are forwarded to `UIApplication.shared.open(...)`.

## 2. JS → Swift Messages (`window.webkit.messageHandlers.p5Bridge.postMessage(payload)`)
Every message is a JSON object `{ type: string, ... }`:

| `type` | Payload Fields | Native Swift Behavior |
| :--- | :--- | :--- |
| `ready` | `{}` | Frontend booted. Flushes queued shortcut/URL actions, sends calendar/reminders/notifications status, and fetches today's calendar & reminders if already authorized. |
| `haptic` | `{ style: "light" \| "medium" \| "heavy" \| "selection" \| "success" \| "warning" }` | Triggers UIKit Taptic Engine feedback. |
| `calendar.status` | `{}` | Replies with `calendarStatus`. |
| `calendar.requestAndFetch` | `{ dateKey: "YYYY-MM-DD" }` | Requests `EKEventStore.requestFullAccessToEvents()`, fetches events for `dateKey` in `Asia/Shanghai`, replies `calendarEvents`. |
| `calendar.fetch` | `{ dateKey: "YYYY-MM-DD" }` | Fetches events for `dateKey` if authorized. |
| `calendar.createEvent` | `{ title, dateKey, slotId, location? }` | Creates event in default iOS Calendar and replies `calendarCreated`. |
| `reminders.status` | `{}` | Replies with `remindersStatus` (`notDetermined` \| `authorized` \| `denied`). |
| `reminders.requestAndFetch` | `{ dateKey: "YYYY-MM-DD" }` | Requests `EKEventStore.requestFullAccessToReminders()` (iOS 17+), then fetches all incomplete reminders + reminders completed today, replies `remindersList`. |
| `reminders.fetch` | `{ dateKey: "YYYY-MM-DD" }` | Fetches reminders if already authorized; otherwise replies `remindersStatus`. |
| `reminders.complete` | `{ id: string, completed: boolean }` | Marks the `EKReminder` completed/incomplete in `EKEventStore` (syncs via iCloud), replies `reminderUpdated`. |
| `reminders.create` | `{ title: string, dateKey?: "YYYY-MM-DD", slotId?: string, notes?: string }` | Creates a new `EKReminder` in default reminder list (setting dueDateComponents in `Asia/Shanghai` if `dateKey` given), replies `reminderCreated` + refreshed `remindersList`. |
| `notifications.status` | `{}` | Replies with `notificationsStatus` (`notDetermined` \| `authorized` \| `denied`). |
| `notifications.requestAndSchedule` | `{ items: [{ id, title, body, hour, minute, repeats? }] }` | Requests `UNUserNotificationCenter` alert/sound/badge authorization, clears old `p5-slot-*` pending requests, schedules the provided local notifications (in `Asia/Shanghai`), replies `notificationsScheduled`. |
| `notifications.clear` | `{}` | Removes all pending `p5-slot-*` notifications and replies `notificationsStatus`. |
| `state.sync` | `{ dateKey, currentSlotId, quests, locations }` | Persists lightweight JSON snapshot to `UserDefaults.standard` (`p5_phone_native_mirror_v1`). |
| `ai.config.get` | `{}` | Replies with `aiConfig` (`provider`, `baseUrl`, `model`, `hasApiKey`, `apiKeyMasked` — never returns plaintext key). |
| `ai.config.save` | `{ provider: "openai" \| "gemini", baseUrl?, model?, apiKey?, clearApiKey? }` | Saves `provider`/`baseUrl`/`model` to `UserDefaults` and stores `apiKey` securely in iOS Keychain (keeps existing key if `apiKey` omitted/empty unless `clearApiKey: true`). Replies with `aiConfigSaved`. |
| `ai.test` | `{ requestId: string }` | Sends a lightweight ping completion to the configured provider via `URLSession` (zero CORS), replies with `aiTestResult`. |
| `ai.chat` | `{ requestId: string, systemPrompt: string, messages: [{ role: "user" \| "assistant", content: string }] }` | Calls OpenAI-compatible `/chat/completions` or Google Gemini `generateContent` via `URLSession`, parses structured JSON `{ reply, proposals }` with graceful plain-text fallback, and replies with `aiChatResult`. |
| `openUrl` | `{ url: string }` | Opens external URL via `UIApplication.shared.open`. |

## 3. Swift → JS Events (`window.__P5_NATIVE__.onNativeMessage(payload)`)

| `type` | Payload Fields | Frontend Behavior |
| :--- | :--- | :--- |
| `calendarStatus` | `{ status }` | Updates calendar connect/write UI. |
| `calendarEvents` | `{ dateKey, status: "authorized", events: [{ id, title, startHHMM, endHHMM, location, calendarTitle, isAllDay }] }` | Merges real iOS Calendar events into Today's slots. |
| `calendarCreated` | `{ ok, title?, error? }` | Toast confirmation. |
| `remindersStatus` | `{ status }` | Updates reminders connect button state. |
| `remindersList` | `{ dateKey, status: "authorized", items: [{ id, title, notes, listTitle, priority, dueDateKey, dueHHMM, isCompleted }] }` | Places reminders scheduled for `dateKey` directly into matching Today time slots (`morning`/`lunch`/`afternoon`/`evening`) and collects unscheduled inbox items in a compact drawer. |
| `reminderUpdated` | `{ ok, id, completed, error? }` | Confirms sync or rolls back on failure. |
| `reminderCreated` | `{ ok, title?, error? }` | Toast confirmation. |
| `notificationsStatus` | `{ status, scheduledCount? }` | Updates notification toggle button state. |
| `notificationsScheduled` | `{ ok, status, count, error? }` | Toast confirmation of scheduled slot reminders. |
| `aiConfig` | `{ provider, baseUrl, model, hasApiKey, apiKeyMasked }` | Updates SNS API settings UI without exposing plaintext API keys. |
| `aiConfigSaved` | `{ ok, config, error? }` | Confirms saved API provider/relay configuration. |
| `aiTestResult` | `{ requestId, ok, latencyMs?, model?, error? }` | Displays connection test latency or error in SNS settings. |
| `aiChatResult` | `{ requestId, ok, reply?, proposals?, error? }` | Renders AI strategist bubble and selectively acceptable action proposals in SNS. |
| `action` | `{ action: "openMap" \| "addTask" \| "stepQuest" \| "openToday", ... }` | Executes Shortcut / URL / notification tap action immediately. |
