# P5 Phone — Native Swift ↔ WebView Bridge Contract (V5)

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
| `ai.config.get` | `{}` | Replies with `aiConfig`: `{ activeProfileId, profiles: [{ id, name, provider, baseUrl, model, cachedModels, hasApiKey, apiKeyMasked }] }` (never returns plaintext keys). Migrates legacy single config automatically. |
| `ai.config.save` | `{ id?, name?, provider: "openai" \| "gemini", baseUrl?, model?, cachedModels?, apiKey?, clearApiKey?, activate?: boolean }` | Creates or updates a profile in `UserDefaults`, saves its `apiKey` in iOS Keychain under per-profile account `api_key_<id>`, optionally activates it, and replies with `aiConfigSaved`. |
| `ai.config.select` | `{ id: string }` | Switches `activeProfileId` to `id` and replies with `aiConfig`. |
| `ai.config.delete` | `{ id: string }` | Deletes profile `id` (and removes its Keychain key; ensures at least 1 profile remains), replies with `aiConfigSaved`. |
| `ai.models.fetch` | `{ requestId: string, profileId?: string }` | Calls OpenAI-compatible `GET /v1/models` or Gemini `GET /models` via `URLSession` (zero CORS), caches the returned model IDs on that profile, and replies with `aiModelsResult`. |
| `ai.test` | `{ requestId: string, profileId?: string }` | Sends a lightweight ping completion to the active (or specified) profile via `URLSession`, replies with `aiTestResult`. |
| `ai.chat` | `{ requestId: string, systemPrompt: string, messages: [{ role: "user" \| "assistant", content: string }] }` | Calls active profile's OpenAI-compatible `/chat/completions` or Gemini `generateContent` via `URLSession`, parses `{ reply, proposals }` with plain-text fallback, and replies with `aiChatResult`. |
| `ai.chat.stream` | Same fields as `ai.chat`. Use a unique `requestId` for each active stream. | Streams raw Markdown and optional `<proposals>` / `<memory>` tags via OpenAI-compatible or Gemini SSE. Sends batched `aiChatDelta` events followed by `aiChatResult`. |
| `ai.chat.cancel` | `{ requestId: string }` | Stops the active stream for that ID. Unknown IDs are ignored. |
| `sync.config.get` | `{}` | Replies with `syncConfig`: `{ configured, serverUrl, hasToken, lastSyncAt }` (never returns plaintext device token). |
| `sync.pair` | `{ requestId: string, serverUrl: string, phoneKey: string }` | Calls `POST <serverUrl>/api/pair` via `URLSession` (zero CORS, redirects blocked), stores returned device Bearer token in iOS Keychain, and replies with `syncPairResult` + `syncConfig`. |
| `sync.clear` | `{}` | Removes the stored sync server URL and Keychain device token, replies with `syncConfig`. |
| `sync.run` | `{ requestId: string, clientVersion: number, dirty: boolean, state?: object, scheduleTemplate?: object, ackInboxIds?: [string] }` | Automatically attaches 7-day `EventKit` calendar events and current reminders (if authorized), calls `POST <serverUrl>/api/sync`, executes any queued `reminderCommands` via `RemindersService`, acks results, and replies with `syncResult`. |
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
| `aiConfig` | `{ activeProfileId, profiles: [...] }` | Updates SNS multi-profile settings UI without exposing plaintext API keys. |
| `aiConfigSaved` | `{ ok, activeProfileId, profiles: [...], savedId?, error? }` | Confirms saved/deleted profile state. |
| `aiModelsResult` | `{ requestId, profileId, ok, models?: [string], error? }` | Populates dynamically discovered model selector in SNS settings. |
| `aiTestResult` | `{ requestId, ok, latencyMs?, model?, error? }` | Displays connection test latency or error in SNS settings. |
| `aiChatDelta` | `{ requestId, delta: string, thinkingDelta: string }` | Appends the two chunks to the request's reply and thinking text. Either chunk can be empty. |
| `aiChatResult` | `{ requestId, ok, reply?, proposals?, rawReply?, thinkingText?, model?, latencyMs?, cancelled?, error? }` | `ai.chat` success returns `reply` and `proposals`. Stream success returns the full `rawReply` and `thinkingText` strings, `model`, and `latencyMs` after the last delta. Cancellation returns `ok: false`, `cancelled: true`, and `error: "已停止生成"`. Other failures return `ok: false` and `error`. |
| `action` | `{ action: "openMap" \| "addTask" \| "stepQuest" \| "openToday", ... }` | Executes Shortcut / URL / notification tap action immediately. |
| `syncConfig` | `{ configured: boolean, serverUrl: string, hasToken: boolean, lastSyncAt: number }` | Updates Cloud Sync / MCP settings UI without exposing plaintext tokens. |
| `syncPairResult` | `{ requestId: string, ok: boolean, serverUrl?: string, error?: string }` | Confirms pairing success or displays pairing error. |
| `syncResult` | `{ requestId: string, ok: boolean, version?: number, mode?: string, state?: object, inbox?: [...], skipped?: boolean, error?: string }` | Applies merged server state, delivers any queued MCP SNS messages, and re-renders active view. |
| `appForeground` | `{ dateKey: "YYYY-MM-DD" }` | Triggered when iOS `scenePhase` becomes `.active`; prompts frontend to refresh calendar/reminders and pull latest cloud sync changes. |
