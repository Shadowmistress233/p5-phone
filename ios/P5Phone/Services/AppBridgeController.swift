import Combine
import Security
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
    private let dot = DotInboxService()
    private var dotTask: Task<Void, Never>?
    private let aiChat = AIChatService()
    private weak var webView: WKWebView?
    private var isReady = false
    private var pendingActions: [Action] = []
    private var activeChatTasks: [String: Task<Void, Never>] = [:]

    private init() {}

    func attach(_ webView: WKWebView) {
        self.webView = webView
        isReady = false
    }

    func detach(_ webView: WKWebView) {
        guard self.webView === webView else { return }
        dotTask?.cancel()
        for task in activeChatTasks.values { task.cancel() }
        resetReadiness(for: webView)
        self.webView = nil
    }

    func resetReadiness(for webView: WKWebView) {
        if self.webView === webView { isReady = false }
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
            Task {
                if reminders.status == .authorized {
                    await sendRemindersList(for: calendar.todayKey())
                }
            }
            Task { await sendNotificationsStatus() }
        case "haptic":
            if let style = payload["style"] as? String { HapticsService.play(style) }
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
        case "dot.status":
            send("dotStatus", ["state": dot.status])
        case "dot.pair":
            guard let presenter = webView.window?.rootViewController,
                  presenter.presentedViewController == nil else {
                send("dotStatus", ["state": dot.status])
                return
            }
            let alert = UIAlertController(
                title: "连接 Dot",
                message: "将今天的本地课表、地点与行动同步到 navi.shadowmistress.me，不含系统日历。会替换网页配对，配对码保存在本机钥匙串。",
                preferredStyle: .alert
            )
            alert.addTextField { field in
                field.placeholder = "手机配对码"
                field.isSecureTextEntry = true
                field.autocapitalizationType = .none
                field.autocorrectionType = .no
            }
            alert.addAction(UIAlertAction(title: "取消", style: .cancel) { [weak self] _ in
                guard let self else { return }
                self.send("dotStatus", ["state": self.dot.status])
            })
            let input = alert.textFields?.first
            alert.addAction(UIAlertAction(title: "配对", style: .default) { [weak self] _ in
                guard let self else { return }
                let key = input?.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                input?.text = nil
                self.dotTask?.cancel()
                self.dotTask = Task {
                    let state = await self.dot.pair(key)
                    if !Task.isCancelled { self.send("dotStatus", ["state": state]) }
                }
            })
            presenter.present(alert, animated: true)
        case "dot.disconnect":
            dotTask?.cancel()
            send("dotStatus", ["state": dot.disconnect()])
        case "dot.sync":
            guard let requestId = payload["requestId"] as? String,
                  let date = payload["date"] as? String,
                  let schedule = payload["schedule"] as? String else { return }
            let ack = payload["ack"] as? String
            dotTask?.cancel()
            dotTask = Task {
                var result = await dot.sync(date: date, schedule: schedule, ack: ack)
                guard !Task.isCancelled else { return }
                result["requestId"] = requestId
                send("dotResult", result)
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
            if type == "ai.chat.stream" {
                startChatStream(requestId: requestId, systemPrompt: systemPrompt, messages: messages, webView: webView)
                return
            }
            Task { [weak self, weak webView] in
                guard let self else { return }
                var fields: [String: Any] = ["requestId": requestId, "ok": true]
                do {
                    let result = try await aiChat.chat(systemPrompt: systemPrompt, messages: messages)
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
        case "openUrl":
            if let value = payload["url"] as? String, let url = URL(string: value) {
                openExternalURL(url)
            }
        default:
            break
        }
    }

    private func startChatStream(
        requestId: String, systemPrompt: String, messages: [[String: String]], webView: WKWebView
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
                let result = try await aiChat.chatStream(systemPrompt: systemPrompt, messages: messages) { content, thinking in
                    // AIChatService invokes the callback synchronously on the main actor.
                    MainActor.assumeIsolated { batch.append(content, thinking) }
                }
                try Task.checkCancellation()
                fields["rawReply"] = result.rawReply
                fields["thinkingText"] = result.thinkingText
                fields["model"] = result.model
                fields["latencyMs"] = result.latencyMs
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

    private func send(_ type: String, _ fields: [String: Any]) {
        var payload = fields
        payload["type"] = type
        guard let webView,
              let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.__P5_NATIVE__?.onNativeMessage(\(json))", completionHandler: nil)
    }
}

// MARK: - Dot inbox (single-device, foreground only)
@MainActor
private final class DotInboxService {
    private let origin = "https://navi.shadowmistress.me"
    private let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.p5phone.dot",
        kSecAttrAccount as String: "phone"
    ]
    private var sessionCookie: String?
    private let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.timeoutIntervalForResource = 12
        return URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
    }()

    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask,
                        willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    private enum Failure: Error { case invalidKey, storage, server }

    private func readKey() throws -> String? {
        var lookup = query
        lookup[kSecReturnData as String] = true
        var item: CFTypeRef?
        let result = SecItemCopyMatching(lookup as CFDictionary, &item)
        if result == errSecItemNotFound { return nil }
        guard result == errSecSuccess, let data = item as? Data,
              let key = String(data: data, encoding: .utf8) else { throw Failure.storage }
        return key
    }

    var status: String {
        do { return try readKey() == nil ? "unpaired" : "paired" }
        catch { return "storage" }
    }

    func disconnect() -> String {
        sessionCookie = nil
        let result = SecItemDelete(query as CFDictionary)
        return result == errSecSuccess || result == errSecItemNotFound ? "unpaired" : "storage"
    }

    private func post(_ path: String, body: Data, cookie: String? = nil) async throws -> (Data, HTTPURLResponse) {
        var request = URLRequest(url: URL(string: origin + path)!)
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue(origin, forHTTPHeaderField: "Origin")
        if let cookie {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue("1", forHTTPHeaderField: "X-P5-Navi")
            request.setValue(cookie, forHTTPHeaderField: "Cookie")
        } else {
            request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await session.data(for: request)
        try Task.checkCancellation()
        guard let http = response as? HTTPURLResponse else { throw Failure.server }
        return (data, http)
    }

    private func login(_ key: String) async throws -> String {
        guard key.count == 64, key.allSatisfy({ $0.isASCII && $0.isHexDigit }) else { throw Failure.invalidKey }
        let (_, response) = try await post("/pair", body: Data("key=\(key)".utf8))
        if response.statusCode == 403 { throw Failure.invalidKey }
        guard response.statusCode == 303,
              let header = response.value(forHTTPHeaderField: "Set-Cookie"),
              let cookie = header.split(separator: ";").first,
              cookie.hasPrefix("__Host-navi=") else { throw Failure.server }
        return String(cookie)
    }

    func pair(_ key: String) async -> String {
        do {
            let cookie = try await login(key)
            try Task.checkCancellation()
            let attributes: [String: Any] = [
                kSecValueData as String: Data(key.utf8),
                kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            ]
            var result = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
            if result == errSecItemNotFound {
                let insert = query.merging(attributes) { _, new in new }
                result = SecItemAdd(insert as CFDictionary, nil)
            }
            guard result == errSecSuccess else { return "storage" }
            sessionCookie = cookie
            return "paired"
        } catch Failure.invalidKey { return "invalid" }
        catch { return "pairFailed" }
    }

    func sync(date: String, schedule: String, ack: String?) async -> [String: Any] {
        do {
            guard let key = try readKey() else { return ["state": "unpaired"] }
            var payload = ["date": date, "schedule": schedule]
            payload["ack"] = ack
            let body = try JSONSerialization.data(withJSONObject: payload)
            for _ in 0..<2 {
                if sessionCookie == nil { sessionCookie = try await login(key) }
                let (data, response) = try await post("/navi-sync", body: body, cookie: sessionCookie)
                if response.statusCode == 401 { sessionCookie = nil; continue }
                guard response.statusCode == 200,
                      let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let event = json["event"] else { throw Failure.server }
                return ["state": "online", "event": event]
            }
            return ["state": "offline"]
        } catch Failure.invalidKey { return ["state": "invalid"] }
        catch Failure.storage { return ["state": "storage"] }
        catch { return ["state": "offline"] }
    }
}
