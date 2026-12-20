import EventKit
import Foundation

@MainActor
final class CalendarService {
    private let store = EKEventStore()
    private var permissionRequest: Task<Void, Never>?

    private let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Shanghai")!
        return calendar
    }()

    private lazy var dateFormatter = formatter("yyyy-MM-dd")
    private lazy var timeFormatter = formatter("HH:mm")

    enum Status: String {
        case notDetermined, authorized, denied
    }

    var status: Status {
        switch EKEventStore.authorizationStatus(for: .event) {
        case .notDetermined: return .notDetermined
        case .fullAccess: return .authorized
        default: return .denied
        }
    }

    func requestFullAccessIfNeeded() async {
        if let permissionRequest {
            await permissionRequest.value
            return
        }
        guard status == .notDetermined else { return }

        let request = Task {
            _ = try? await store.requestFullAccessToEvents()
        }
        permissionRequest = request
        await request.value
        permissionRequest = nil
    }

    func todayKey() -> String {
        dateFormatter.string(from: Date())
    }

    func events(for dateKey: String) -> [[String: Any]]? {
        guard status == .authorized,
              let start = date(from: dateKey),
              let end = calendar.date(byAdding: .day, value: 1, to: start) else { return nil }

        let predicate = store.predicateForEvents(withStart: start, end: end, calendars: nil)
        return store.events(matching: predicate)
            .sorted { $0.startDate < $1.startDate }
            .map { event in
                [
                    "id": event.eventIdentifier ?? event.calendarItemIdentifier,
                    "title": event.title ?? "",
                    "startHHMM": timeFormatter.string(from: event.startDate),
                    "endHHMM": timeFormatter.string(from: event.endDate),
                    "location": event.location ?? "",
                    "calendarTitle": event.calendar.title,
                    "isAllDay": event.isAllDay
                ]
            }
    }

    func eventsByDate(from startDateKey: String, days: Int) -> [String: [[String: Any]]]? {
        guard status == .authorized, let startDay = date(from: startDateKey) else { return nil }
        let clamped = max(1, min(14, days))
        var result: [String: [[String: Any]]] = [:]
        for offset in 0..<clamped {
            guard let day = calendar.date(byAdding: .day, value: offset, to: startDay) else { continue }
            let key = dateFormatter.string(from: day)
            result[key] = events(for: key) ?? []
        }
        return result
    }

    func createEvent(title: String, dateKey: String, slotId: String, location: String?) throws {
        guard status == .authorized else { throw CreationError.unauthorized }
        let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty, let day = date(from: dateKey) else { throw CreationError.invalidInput }

        let window: (start: Int, end: Int)
        switch slotId {
        case "morning": window = (9 * 60, 11 * 60 + 30)
        case "lunch": window = (12 * 60, 13 * 60 + 30)
        case "afternoon": window = (14 * 60 + 30, 17 * 60)
        case "evening": window = (19 * 60, 21 * 60)
        default: throw CreationError.invalidInput
        }

        guard let destination = store.defaultCalendarForNewEvents else { throw CreationError.noCalendar }
        let event = EKEvent(eventStore: store)
        event.title = title
        event.location = location
        event.calendar = destination
        event.timeZone = calendar.timeZone
        event.startDate = day.addingTimeInterval(TimeInterval(window.start * 60))
        event.endDate = day.addingTimeInterval(TimeInterval(window.end * 60))
        try store.save(event, span: .thisEvent)
    }

    private func date(from dateKey: String) -> Date? {
        guard let day = dateFormatter.date(from: dateKey),
              dateFormatter.string(from: day) == dateKey else { return nil }
        return day
    }

    private func formatter(_ format: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.dateFormat = format
        return formatter
    }

    private enum CreationError: LocalizedError {
        case unauthorized, invalidInput, noCalendar

        var errorDescription: String? {
            switch self {
            case .unauthorized: return "请先授权 P5 Phone 访问日历。"
            case .invalidInput: return "请检查日程的标题、日期和时段。"
            case .noCalendar: return "请先在系统日历中设置默认日历。"
            }
        }
    }
}
