import Foundation
import UserNotifications

@MainActor
final class NotificationService: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NotificationService()

    private nonisolated static let prefix = "p5-slot-"
    private let center = UNUserNotificationCenter.current()
    private var lastMutation: Task<Void, Never>?

    private override init() {
        super.init()
        center.delegate = self
    }

    func status() async -> (status: String, scheduledCount: Int) {
        let settings = await center.notificationSettings()
        let identifiers = await pendingSlotIdentifiers()
        return (bridgeStatus(settings.authorizationStatus), identifiers.count)
    }

    func requestAndSchedule(items: [[String: Any]]) async -> (ok: Bool, status: String, count: Int, error: String?) {
        await enqueueMutation { [self] in
            var authorization = await center.notificationSettings().authorizationStatus
            if authorization == .notDetermined {
                do {
                    _ = try await center.requestAuthorization(options: [.alert, .sound, .badge])
                    authorization = await center.notificationSettings().authorizationStatus
                } catch {
                    let current = await status()
                    return (false, current.status, current.scheduledCount, error.localizedDescription)
                }
            }

            let status = bridgeStatus(authorization)
            guard status == "authorized" else {
                let identifiers = await pendingSlotIdentifiers()
                return (false, status, identifiers.count, "请在系统设置中允许 P5 Phone 发送通知。")
            }

            await removePendingSlots()
            var schedulingError: String?
            for item in items {
                guard let id = item["id"] as? String, !id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                      let title = item["title"] as? String, let body = item["body"] as? String,
                      let hour = item["hour"] as? Int, (0...23).contains(hour),
                      let minute = item["minute"] as? Int, (0...59).contains(minute) else { continue }

                let content = UNMutableNotificationContent()
                content.title = title
                content.body = body
                content.sound = .default

                let time = DateComponents(
                    calendar: Calendar(identifier: .gregorian),
                    timeZone: TimeZone(identifier: "Asia/Shanghai")!,
                    hour: hour, minute: minute
                )
                let trigger = UNCalendarNotificationTrigger(dateMatching: time, repeats: item["repeats"] as? Bool ?? true)
                let request = UNNotificationRequest(identifier: Self.prefix + id, content: content, trigger: trigger)
                do {
                    try await center.add(request)
                } catch {
                    schedulingError = schedulingError ?? error.localizedDescription
                }
            }
            let identifiers = await pendingSlotIdentifiers()
            return (schedulingError == nil, status, identifiers.count, schedulingError)
        }
    }

    func clearScheduled() async {
        await enqueueMutation { [self] in
            await removePendingSlots()
        }
    }

    // Serialize schedule replacements and clears across authorization and notification-center awaits.
    private func enqueueMutation<Result>(_ operation: @MainActor @escaping () async -> Result) async -> Result {
        let previous = lastMutation
        let task = Task {
            await previous?.value
            return await operation()
        }
        lastMutation = Task { _ = await task.value }
        return await task.value
    }

    private func pendingSlotIdentifiers() async -> [String] {
        await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(Self.prefix) }
    }

    private func removePendingSlots() async {
        let identifiers = await pendingSlotIdentifiers()
        if !identifiers.isEmpty {
            center.removePendingNotificationRequests(withIdentifiers: identifiers)
        }
    }

    private func bridgeStatus(_ status: UNAuthorizationStatus) -> String {
        switch status {
        case .notDetermined: return "notDetermined"
        case .authorized, .provisional, .ephemeral: return "authorized"
        default: return "denied"
        }
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        notification.request.identifier.hasPrefix(Self.prefix) ? [.banner, .sound] : []
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
    ) async {
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier,
              response.notification.request.identifier.hasPrefix(Self.prefix) else { return }
        await MainActor.run {
            AppBridgeController.shared.dispatch(.openToday)
        }
    }
}
