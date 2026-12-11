# P5 Phone — Native Swift ↔ WebView Bridge Contract (V1)

## 1. Local Asset Serving (Zero CORS, Zero Local Server)
- Native iOS shell registers a `WKURLSchemeHandler` for scheme `p5app`.
- Main page loads `p5app://local/index.html`.
- Relative fetches (`./data/schedule.json`, `./app.js`, `./styles.css`, etc.) resolve directly from the bundled `WebApp/` folder with proper MIME types (`text/html`, `text/css`, `application/javascript`, `application/json`, `image/svg+xml`, `image/png`, `application/manifest+json`).
- External links (`https://`, `http://`, `baidumap://`, `maps://`) opened via `target="_blank"` or `openExternalUrl` are forwarded to `UIApplication.shared.open(...)`.

## 2. JS → Swift Messages (`window.webkit.messageHandlers.p5Bridge.postMessage(payload)`)
Every message is a JSON object `{ type: string, ... }`:

| `type` | Payload Fields | Native Swift Behavior |
| :--- | :--- | :--- |
| `ready` | `{}` | Frontend booted. Swift immediately flushes any pending shortcut/URL action and triggers calendar sync for today (if authorized). |
| `haptic` | `{ style: "light" \| "medium" \| "heavy" \| "selection" \| "success" \| "warning" }` | Triggers `UIImpactFeedbackGenerator`, `UISelectionFeedbackGenerator`, or `UINotificationFeedbackGenerator`. |
| `calendar.status` | `{}` | Replies with `calendarStatus` (`notDetermined`, `authorized`, `denied`). |
| `calendar.requestAndFetch` | `{ dateKey: "YYYY-MM-DD" }` | Requests `EKEventStore.requestFullAccessToEvents()` (iOS 17+) if needed, then fetches all non-all-day & all-day events for `dateKey` in `Asia/Shanghai` timezone and sends `calendarEvents`. |
| `calendar.fetch` | `{ dateKey: "YYYY-MM-DD" }` | Fetches events for `dateKey` only if already authorized; sends `calendarEvents` (or `calendarStatus`). |
| `calendar.createEvent` | `{ title: string, dateKey: "YYYY-MM-DD", slotId: string, location?: string }` | Creates an event in the user's default iOS Calendar (matching the slot time window in `Asia/Shanghai`) and replies with `calendarCreated`. |
| `state.sync` | `{ dateKey, currentSlotId, quests: [{ id, title, subtasks: [{ id, label, current, target, unit }] }], locations: [{ id, name }] }` | Persists lightweight JSON snapshot to `UserDefaults.standard` (key `p5_phone_native_mirror_v1`) so Swift `AppIntents` / future SwiftUI views & widgets can read live quests and locations. |
| `openUrl` | `{ url: string }` | Opens URL via `UIApplication.shared.open`. |

## 3. Swift → JS Events (`window.__P5_NATIVE__.onNativeMessage(payload)`)
Swift calls `webView.evaluateJavaScript("window.__P5_NATIVE__?.onNativeMessage(\(json))")`:

| `type` | Payload Fields | Frontend Behavior |
| :--- | :--- | :--- |
| `calendarStatus` | `{ status: "notDetermined" \| "authorized" \| "denied" }` | Updates calendar sync badge/button state. |
| `calendarEvents` | `{ dateKey: "YYYY-MM-DD", status: "authorized", events: [{ id, title, startHHMM, endHHMM, location, calendarTitle, isAllDay }] }` | Merges real iOS Calendar events into Today's slots for `dateKey` (falls back to `schedule.json` if empty or unauthorized). |
| `calendarCreated` | `{ ok: boolean, title?: string, error?: string }` | Shows P5 toast confirmation. |
| `action` | `{ action: "openMap" \| "addTask" \| "stepQuest" \| "openToday", locationId?: string, text?: string, slotId?: string, questId?: string, subtaskId?: string, delta?: number }` | Executes Shortcut / AppIntent / `p5phone://` URL action immediately inside the UI. |

## 4. Supported URL Scheme (`p5phone://`) & AppIntents (Shortcuts)
- `p5phone://map/<locationId>` → Opens Map tab focused on `<locationId>` (e.g. `canteen-1`, `lushannanlu`, `dorm`, `academic-ab`).
- `p5phone://add?text=<encoded>&slot=<morning|lunch|afternoon|evening>` → Adds a task to today's target slot (defaults to current Beijing time slot).
- `p5phone://quest/<questId>/step?subtask=<subtaskId>&delta=1` → Increments a quest subtask and opens/toasts progress.
- `p5phone://today` → Opens Today tab.

Three native `AppIntent` shortcuts exposed to Apple Shortcuts / Siri / Automations:
1. **打开地点选项 (`OpenLocationIntent`)** — Picks a location (defaulting to mirrored locations or ID) and opens the Map sheet.
2. **添加今日待办 (`AddSlotTaskIntent`)** — Accepts task text + optional time slot and adds it to Today.
3. **记录委托进度 (`IncrementQuestIntent`)** — Increments a quest subtask by +1 (e.g. CS61C Lecture +1).
