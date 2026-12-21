import Combine
import UIKit
import WebKit

@MainActor
final class AppBridgeController: ObservableObject {
    static let shared = AppBridgeController()
    static let mirrorKey = "p5_phone_native_mirror_v1"

    enum Action {
        case openMap(locationId: String)
        case addTask(text: String, slotId: String?)
        case stepQuest(questId: String, subtaskId: String?, delta: Int)
        case openToday

        var fields: [String: Any] {
            switch self {
            case let .openMap(locationId):
                return ["action": "openMap", "locationId": locationId]
            case let .addTask(text, slotId):
                var payload: [String: Any] = ["action": "addTask", "text": text]
                if let slotId { payload["slotId"] = slotId }
                return payload
            case let .stepQuest(questId, subtaskId, delta):
                var payload: [String: Any] = ["action": "stepQuest", "questId": questId, "delta": delta]
                if let subtaskId { payload["subtaskId"] = subtaskId }
                return payload
            case .openToday:
                return ["action": "openToday"]
            }
        }
    }

    @MainActor
    private final class ChatDeltaBatch {
        private var content = ""
        private var thinking = ""
        private var timer: Task<Void, Never>?
        private let send: (String, String) -> Void

        init(send: @escaping (String, String) -> Void) {
            self.send = send
        }

        func append(_ contentDelta: String, _ thinkingDelta: String) {
            content += contentDelta
            thinking += thinkingDelta
            if content.count + thinking.count >= 24 {
                flush()
            } else if timer == nil {
                timer = Task { [weak self] in
                    do {
                        try await Task.sleep(for: .milliseconds(35))
                    } catch {
                        return
                    }
                    self?.flush()
                }
            }
        }

        func flush() {
            timer?.cancel()
            timer = nil
            guard !content.isEmpty || !thinking.isEmpty else { return }
            send(content, thinking)
            content = ""
            thinking = ""
        }
    }

    private let calendar = CalendarService()
    private let reminders = RemindersService()
    private let notifications = NotificationService.shared
    private let aiChat = AIChatService()
    private let naviSync = NaviSyncService()
    private weak var webView: WKWebView?
    private var isReady = false
    private var pendingActions: [Action] = []
    private var activeChatTasks: [String: Task<Void, Never>] = [:]
    private var isSyncInFlight = false

    private init() {}

    func attach(_ webView: WKWebView) {
        self.webView = webView
        isReady = false
    }

    func detach(_ webView: WKWebView) {
        guard self.webView === webView else { return }
        for task in activeChatTasks.values { task.cancel() }
        resetReadiness(for: webView)
        self.webView = nil
    }

    func resetReadiness(for webView: WKWebView) {
        if self.webView === webView { isReady = false }
    }

    func sendSelectionAction(_ action: String) {
        guard isReady, webView != nil else { return }
        HapticsService.play("selection")
        send("snsSelectionAction", ["action": action])
    }

    func notifyAppForeground() {
        guard isReady, webView != nil else { return }
        let today = calendar.todayKey()
        if calendar.status == .authorized {
            sendCalendarEvents(for: today)
        }
        Task {
            if reminders.status == .authorized {
                await sendRemindersList(for: today)
            }
        }
        send("appForeground", ["dateKey": today])
    }

    func dispatch(_ action: Action) {
        if isReady, webView != nil {
            send("action", action.fields)
            if case .openToday = action, calendar.status == .authorized {
                sendCalendarEvents(for: calendar.todayKey())
            }
        } else {
            pendingActions.append(action)
        }
    }

    func handleDeepLink(_ url: URL) {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.scheme?.lowercased() == "p5phone",
              components.user == nil, components.password == nil, components.port == nil else { return }

        let path = components.percentEncodedPath.split(separator: "/")
        let query = components.queryItems ?? []
        func value(_ name: String) -> String? {
            query.first { $0.name == name }?.value
        }

        switch components.host?.lowercased() {
        case "map" where path.count == 1:
            guard let id = String(path[0]).removingPercentEncoding, !id.isEmpty else { return }
            dispatch(.openMap(locationId: id))
        case "add" where path.isEmpty:
            guard let text = value("text"), !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
            let slotId = value("slot").flatMap(SlotOption.init(rawValue:))?.rawValue
            dispatch(.addTask(text: text, slotId: slotId))
        case "quest" where path.count == 2 && path[1] == "step":
            guard let id = String(path[0]).removingPercentEncoding, !id.isEmpty else { return }
            let delta = value("delta").flatMap(Int.init) ?? 1
            dispatch(.stepQuest(questId: id, subtaskId: value("subtask"), delta: delta))
        case "today" where path.isEmpty:
            dispatch(.openToday)
        default:
            break
        }
    }

    func openExternalURL(_ url: URL) {
        switch url.scheme?.lowercased() {
        case "https", "http":
            guard let host = url.host, !host.isEmpty else { return }
        case "baidumap", "maps":
            break
        default:
            return
        }
        UIApplication.shared.open(url)
    }

    func receive(_ message: WKScriptMessage) {
        guard message.name == "p5Bridge", let webView, message.webView === webView,
              message.frameInfo.isMainFrame,
              let source = message.frameInfo.request.url, LocalAssetSchemeHandler.isLocal(source),
              let payload = message.body as? [String: Any], let type = payload["type"] as? String else { return }

        switch type {
        case "ready":
            guard !isReady else { return }
            isReady = true
            let actions = pendingActions
            pendingActions.removeAll()
            for action in actions { send("action", action.fields) }
            sendCalendarStatus()
            if calendar.status == .authorized {
                sendCalendarEvents(for: calendar.todayKey())
            }
            sendRemindersStatus()
            send("aiConfig", aiChat.publicConfigPayload())
            send("syncConfig", naviSync.publicConfigPayload())
            Task {
                if reminders.status == .authorized {
                    await sendRemindersList(for: calendar.todayKey())
                }
            }
            Task { await sendNotificationsStatus() }
        case "haptic":
            if let style = payload["style"] as? String { HapticsService.play(style) }
        case "sns.selectionState":
            if let selectable = webView as? P5SelectableWebView {
                selectable.hasSnsBubbleSelection = (payload["active"] as? Bool) ?? false
            }
        case "calendar.status":
            sendCalendarStatus()
        case "calendar.requestAndFetch":
            guard let dateKey = payload["dateKey"] as? String else { return }
            Task { [weak self, weak webView] in
                guard let self else { return }
                await calendar.requestFullAccessIfNeeded()
                guard let webView, self.webView === webView else { return }
                sendCalendarEvents(for: dateKey)
            }
        case "calendar.fetch":
            if let dateKey = payload["dateKey"] as? String { sendCalendarEvents(for: dateKey) }
        case "calendar.createEvent":
            createCalendarEvent(payload)
        case "reminders.status":
            sendRemindersStatus()
        case "reminders.requestAndFetch", "reminders.fetch":
            guard let dateKey = payload["dateKey"] as? String else { return }
            Task {
                if type == "reminders.requestAndFetch" {
                    await reminders.requestFullAccessIfNeeded()
                }
                await sendRemindersList(for: dateKey)
            }
        case "reminders.complete":
            updateReminder(payload)
        case "reminders.create":
            createReminder(payload)
        case "notifications.status":
            Task { await sendNotificationsStatus() }
        case "notifications.requestAndSchedule":
            guard let items = payload["items"] as? [[String: Any]] else {
                Task {
                    let current = await notifications.status()
                    send("notificationsScheduled", [
                        "ok": false, "status": current.status, "count": current.scheduledCount,
                        "error": "请检查通知时段设置。"
                    ])
                }
                return
            }
            Task {
                let result = await notifications.requestAndSchedule(items: items)
                var fields: [String: Any] = ["ok": result.ok, "status": result.status, "count": result.count]
                if let error = result.error { fields["error"] = error }
                send("notificationsScheduled", fields)
            }
        case "notifications.clear":
            Task {
                await notifications.clearScheduled()
                await sendNotificationsStatus()
            }
        case "ai.config.get":
            send("aiConfig", aiChat.publicConfigPayload())
        case "ai.config.save":
            updateAIConfig { try aiChat.saveConfig(payload) }
        case "ai.config.select":
            guard let id = payload["id"] as? String else { return }
            aiChat.selectProfile(id: id)
            send("aiConfig", aiChat.publicConfigPayload())
        case "ai.config.delete":
            guard let id = payload["id"] as? String else { return }
            updateAIConfig {
                try aiChat.deleteProfile(id: id)
                return nil
            }
        case "ai.models.fetch":
            guard let requestId = payload["requestId"] as? String else { return }
            let profileId = payload["profileId"] as? String
            Task { [weak self, weak webView] in
                guard let self else { return }
                let result = await aiChat.fetchModels(profileId: profileId)
                guard let webView, self.webView === webView else { return }
                var fields: [String: Any] = [
                    "requestId": requestId, "profileId": result.profileId,
                    "ok": result.ok, "models": result.models
                ]
                if let error = result.error { fields["error"] = error }
                send("aiModelsResult", fields)
                if result.ok { send("aiConfig", aiChat.publicConfigPayload()) }
            }
        case "ai.test":
            guard let requestId = payload["requestId"] as? String else { return }
            let profileId = payload["profileId"] as? String
            Task { [weak self, weak webView] in
                guard let self else { return }
                let result = await aiChat.testConnection(profileId: profileId)
                guard let webView, self.webView === webView else { return }
                var fields: [String: Any] = [
                    "requestId": requestId, "ok": result.ok, "latencyMs": result.latencyMs, "model": result.model
                ]
                if let error = result.error { fields["error"] = error }
                send("aiTestResult", fields)
            }
        case "ai.bridge.request":
            guard let requestId = payload["requestId"] as? String,
                  let method = payload["method"] as? String,
                  let path = payload["path"] as? String else { return }
            let body = payload["body"] as? [String: Any]
            Task { [weak self, weak webView] in
                guard let self else { return }
                var fields: [String: Any] = ["requestId": requestId, "ok": true]
                do {
                    let result = try await aiChat.bridgeJsonRequest(method: method, path: path, body: body)
                    fields["status"] = result.status
                    fields["data"] = result.data
                    if !(200..<300).contains(result.status) {
                        fields["ok"] = false
                        if let dict = result.data as? [String: Any],
                           let errObj = dict["error"] as? [String: Any],
                           let msg = errObj["message"] as? String {
                            fields["error"] = msg
                        } else {
                            fields["error"] = "请求失败（HTTP \(result.status)）"
                        }
                    }
                } catch {
                    fields["ok"] = false
                    fields["error"] = error.localizedDescription
                }
                guard let webView, self.webView === webView else { return }
                send("aiBridgeResult", fields)
            }
        case "ai.chat.cancel":
            guard let requestId = payload["requestId"] as? String else { return }
            activeChatTasks[requestId]?.cancel()
        case "ai.chat", "ai.chat.stream":
            guard let requestId = payload["requestId"] as? String else { return }
            if type == "ai.chat.stream", activeChatTasks[requestId] != nil { return }
            guard let systemPrompt = payload["systemPrompt"] as? String,
                  let messages = payload["messages"] as? [[String: String]],
                  messages.allSatisfy({ message in
                      (message["role"] == "user" || message["role"] == "assistant") && message["content"] != nil
                  }) else {
                send("aiChatResult", ["requestId": requestId, "ok": false, "error": "AI 对话消息格式无效。"])
                return
            }
            let sessionId = payload["sessionId"] as? String
            let contactId = payload["contactId"] as? String
            let threadId = payload["threadId"] as? String
            let newThread = (payload["newThread"] as? Bool) ?? false
            let ephemeral = (payload["ephemeral"] as? Bool) ?? false
            let modelOverride = payload["model"] as? String
            if type == "ai.chat.stream" {
                startChatStream(
                    requestId: requestId, systemPrompt: systemPrompt, messages: messages,
                    sessionId: sessionId, contactId: contactId, threadId: threadId,
                    newThread: newThread, ephemeral: ephemeral, modelOverride: modelOverride, webView: webView
                )
                return
            }
            Task { [weak self, weak webView] in
                guard let self else { return }
                var fields: [String: Any] = ["requestId": requestId, "ok": true]
                do {
                    let result = try await aiChat.chat(
                        systemPrompt: systemPrompt, messages: messages, sessionId: sessionId
                    )
                    fields["reply"] = result.reply
                    fields["proposals"] = result.proposals
                } catch {
                    fields["ok"] = false
                    fields["error"] = error.localizedDescription
                }
                guard let webView, self.webView === webView else { return }
                send("aiChatResult", fields)
            }
        case "state.sync":
            var snapshot = payload
            snapshot.removeValue(forKey: "type")
            if let data = try? JSONSerialization.data(withJSONObject: snapshot),
               let json = String(data: data, encoding: .utf8) {
                UserDefaults.standard.set(json, forKey: Self.mirrorKey)
            }
        case "sync.config.get":
            send("syncConfig", naviSync.publicConfigPayload())
        case "sync.pair":
            guard let requestId = payload["requestId"] as? String else { return }
            let serverUrl = (payload["serverUrl"] as? String) ?? ""
            let phoneKey = (payload["phoneKey"] as? String) ?? ""
            Task { [weak self, weak webView] in
                guard let self else { return }
                var fields: [String: Any] = ["requestId": requestId, "ok": true]
                do {
                    let config = try await naviSync.pair(serverUrl: serverUrl, phoneKey: phoneKey)
                    fields.merge(config) { current, _ in current }
                } catch {
                    fields["ok"] = false
                    fields["error"] = error.localizedDescription
                }
                guard let webView, self.webView === webView else { return }
                send("syncPairResult", fields)
                send("syncConfig", naviSync.publicConfigPayload())
            }
        case "sync.clear":
            naviSync.clearPairing()
            send("syncConfig", naviSync.publicConfigPayload())
        case "sync.run":
            guard let requestId = payload["requestId"] as? String else { return }
            runCloudSync(requestId: requestId, payload: payload, webView: webView)
        case "openUrl":
            if let value = payload["url"] as? String, let url = URL(string: value) {
                openExternalURL(url)
            }
        default:
            break
        }
    }

    private func startChatStream(
        requestId: String, systemPrompt: String, messages: [[String: String]],
        sessionId: String?, contactId: String?, threadId: String?,
        newThread: Bool, ephemeral: Bool, modelOverride: String?, webView: WKWebView
    ) {
        activeChatTasks[requestId] = Task { [weak self, weak webView] in
            guard let self else { return }
            defer { activeChatTasks[requestId] = nil }

            let batch = ChatDeltaBatch { [weak self, weak webView] content, thinking in
                guard let self, let webView, self.webView === webView else { return }
                send("aiChatDelta", ["requestId": requestId, "delta": content, "thinkingDelta": thinking])
            }
            var fields: [String: Any] = ["requestId": requestId, "ok": true]
            do {
                let result = try await aiChat.chatStream(
                    systemPrompt: systemPrompt, messages: messages, sessionId: sessionId,
                    contactId: contactId, threadId: threadId, newThread: newThread,
                    ephemeral: ephemeral, modelOverride: modelOverride
                ) { content, thinking in
                    // AIChatService invokes the callback synchronously on the main actor.
                    MainActor.assumeIsolated { batch.append(content, thinking) }
                }
                try Task.checkCancellation()
                fields["rawReply"] = result.rawReply
                fields["thinkingText"] = result.thinkingText
                fields["model"] = result.model
                fields["latencyMs"] = result.latencyMs
                if let tid = result.threadId { fields["threadId"] = tid }
            } catch is CancellationError {
                fields["ok"] = false
                fields["cancelled"] = true
                fields["error"] = "已停止生成"
            } catch {
                fields["ok"] = false
                fields["error"] = error.localizedDescription
            }
            batch.flush()
            guard let webView, self.webView === webView else { return }
            send("aiChatResult", fields)
        }
    }

    private func updateAIConfig(_ update: () throws -> String?) {
        var fields: [String: Any] = ["ok": true]
        do {
            if let savedId = try update() { fields["savedId"] = savedId }
        } catch {
            fields["ok"] = false
            fields["error"] = error.localizedDescription
        }
        fields.merge(aiChat.publicConfigPayload()) { current, _ in current }
        send("aiConfigSaved", fields)
    }

    private func sendCalendarStatus() {
        send("calendarStatus", ["status": calendar.status.rawValue])
    }

    private func sendCalendarEvents(for dateKey: String) {
        guard let events = calendar.events(for: dateKey) else {
            sendCalendarStatus()
            return
        }
        send("calendarEvents", ["dateKey": dateKey, "status": "authorized", "events": events])
    }

    private func createCalendarEvent(_ payload: [String: Any]) {
        guard let title = payload["title"] as? String, let dateKey = payload["dateKey"] as? String,
              let slotId = payload["slotId"] as? String else {
            send("calendarCreated", ["ok": false, "error": "请填写日程的标题、日期和时段。"])
            return
        }
        do {
            try calendar.createEvent(title: title, dateKey: dateKey, slotId: slotId, location: payload["location"] as? String)
            send("calendarCreated", ["ok": true, "title": title])
        } catch {
            send("calendarCreated", ["ok": false, "error": error.localizedDescription])
        }
    }

    private func sendRemindersStatus() {
        send("remindersStatus", ["status": reminders.status.rawValue])
    }

    private func sendRemindersList(for dateKey: String) async {
        guard let webView else { return }
        let items = await reminders.fetchReminders(for: dateKey)
        guard self.webView === webView, isReady else { return }
        guard let items else {
            sendRemindersStatus()
            return
        }
        send("remindersList", ["dateKey": dateKey, "status": "authorized", "items": items])
    }

    private func updateReminder(_ payload: [String: Any]) {
        guard let id = payload["id"] as? String, let completed = payload["completed"] as? Bool else { return }
        var fields: [String: Any] = ["ok": true, "id": id, "completed": completed]
        do {
            try reminders.setCompleted(id: id, completed: completed)
        } catch {
            fields["ok"] = false
            fields["error"] = error.localizedDescription
        }
        send("reminderUpdated", fields)
    }

    private func createReminder(_ payload: [String: Any]) {
        guard let title = payload["title"] as? String else {
            send("reminderCreated", ["ok": false, "error": "请填写提醒事项的标题。"])
            return
        }
        let dateKey = payload["dateKey"] as? String
        do {
            try reminders.createReminder(
                title: title, dateKey: dateKey, slotId: payload["slotId"] as? String,
                notes: payload["notes"] as? String
            )
            send("reminderCreated", ["ok": true, "title": title])
            Task { await sendRemindersList(for: dateKey ?? calendar.todayKey()) }
        } catch {
            send("reminderCreated", ["ok": false, "error": error.localizedDescription])
        }
    }

    private func sendNotificationsStatus() async {
        let current = await notifications.status()
        send("notificationsStatus", ["status": current.status, "scheduledCount": current.scheduledCount])
    }

    private func runCloudSync(requestId: String, payload: [String: Any], webView: WKWebView) {
        guard !isSyncInFlight else {
            send("syncResult", ["requestId": requestId, "ok": false, "skipped": true, "error": "同步正在进行中"])
            return
        }
        isSyncInFlight = true
        Task { [weak self, weak webView] in
            guard let self else { return }
            defer { self.isSyncInFlight = false }
            let todayKey = calendar.todayKey()

            var body: [String: Any] = [
                "clientVersion": payload["clientVersion"] ?? 0,
                "dirty": (payload["dirty"] as? Bool) ?? false
            ]
            if let state = payload["state"] as? [String: Any] {
                body["state"] = state
            }
            if let scheduleTemplate = payload["scheduleTemplate"] as? [String: Any] {
                body["scheduleTemplate"] = scheduleTemplate
            }
            if let ackInboxIds = payload["ackInboxIds"] as? [String], !ackInboxIds.isEmpty {
                body["ackInboxIds"] = ackInboxIds
            }
            if calendar.status == .authorized,
               let calDays = calendar.eventsByDate(from: todayKey, days: 7) {
                body["calendarDays"] = calDays
            }
            if reminders.status == .authorized,
               let currentReminders = await reminders.fetchReminders(for: todayKey) {
                body["reminders"] = currentReminders
            }

            do {
                var response = try await naviSync.sync(payload: body)

                // Execute queued Apple Reminder commands only when Reminders permission is authorized
                if reminders.status == .authorized,
                   let commands = response["reminderCommands"] as? [[String: Any]], !commands.isEmpty {
                    let appliedKey = "p5_phone_applied_rem_cmds_v1"
                    var appliedIds = UserDefaults.standard.stringArray(forKey: appliedKey) ?? []
                    var appliedSet = Set(appliedIds)
                    var results: [[String: Any]] = []

                    for cmd in commands {
                        guard let id = cmd["id"] as? String,
                              let op = cmd["op"] as? String,
                              let cmdPayload = cmd["payload"] as? [String: Any] else { continue }
                        if appliedSet.contains(id) {
                            results.append(["id": id, "ok": true])
                            continue
                        }
                        do {
                            if op == "create" {
                                guard let title = cmdPayload["title"] as? String else {
                                    throw NSError(domain: "P5Sync", code: 1, userInfo: [NSLocalizedDescriptionKey: "缺少标题"])
                                }
                                try reminders.createReminder(
                                    title: title,
                                    dateKey: cmdPayload["dateKey"] as? String,
                                    slotId: cmdPayload["slotId"] as? String,
                                    notes: cmdPayload["notes"] as? String
                                )
                                appliedSet.insert(id)
                                appliedIds.append(id)
                                results.append(["id": id, "ok": true])
                            } else if op == "complete" {
                                guard let remId = cmdPayload["id"] as? String else {
                                    throw NSError(domain: "P5Sync", code: 2, userInfo: [NSLocalizedDescriptionKey: "缺少提醒 ID"])
                                }
                                let completed = (cmdPayload["completed"] as? Bool) ?? true
                                try reminders.setCompleted(id: remId, completed: completed)
                                appliedSet.insert(id)
                                appliedIds.append(id)
                                results.append(["id": id, "ok": true])
                            } else {
                                results.append(["id": id, "ok": false, "error": "未知指令类型"])
                            }
                        } catch {
                            results.append(["id": id, "ok": false, "error": error.localizedDescription])
                        }
                    }

                    if appliedIds.count > 100 {
                        appliedIds = Array(appliedIds.suffix(100))
                    }
                    UserDefaults.standard.set(appliedIds, forKey: appliedKey)

                    if !results.isEmpty {
                        let refreshedReminders = await reminders.fetchReminders(for: todayKey) ?? []
                        let ackBody: [String: Any] = [
                            "clientVersion": response["version"] ?? 0,
                            "dirty": false,
                            "reminderCommandResults": results,
                            "reminders": refreshedReminders
                        ]
                        if let ackResp = try? await naviSync.sync(payload: ackBody) {
                            response = ackResp
                        }
                        await sendRemindersList(for: todayKey)
                    }
                }

                guard let webView, self.webView === webView else { return }
                var out = response
                out["requestId"] = requestId
                out["ok"] = true
                send("syncResult", out)
                send("syncConfig", naviSync.publicConfigPayload())
            } catch {
                guard let webView, self.webView === webView else { return }
                send("syncResult", [
                    "requestId": requestId,
                    "ok": false,
                    "error": error.localizedDescription
                ])
            }
        }
    }

    private func send(_ type: String, _ fields: [String: Any]) {
        var payload = fields
        payload["type"] = type
        guard let webView,
              let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.__P5_NATIVE__?.onNativeMessage(\(json))", completionHandler: nil)
    }
}
