import EventKit
import Foundation

@MainActor
final class RemindersService {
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
        switch EKEventStore.authorizationStatus(for: .reminder) {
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
            _ = try? await store.requestFullAccessToReminders()
        }
        permissionRequest = request
        await request.value
        permissionRequest = nil
    }

    func fetchReminders(for dateKey: String) async -> [[String: Any]]? {
        guard status == .authorized,
              let start = date(from: dateKey),
              let end = calendar.date(byAdding: .day, value: 1, to: start) else { return nil }

        let incompletePredicate = store.predicateForIncompleteReminders(
            withDueDateStarting: nil, ending: nil, calendars: nil
        )
        let completedPredicate = store.predicateForCompletedReminders(
            withCompletionDateStarting: start, ending: end, calendars: nil
        )
        guard let incomplete = await fetch(matching: incompletePredicate),
              let completed = await fetch(matching: completedPredicate) else { return nil }

        // Keep the completion window half-open even if EventKit includes the end boundary.
        let completedToday = completed.filter { reminder in
            guard let date = reminder.completionDate else { return false }
            return date >= start && date < end
        }
        var seen = Set<String>()
        return (completedToday + incomplete).compactMap { reminder -> (Date, Int, [String: Any])? in
            let id = reminder.calendarItemIdentifier
            guard seen.insert(id).inserted else { return nil }
            let components = reminder.dueDateComponents
            let hasTime = components?.hour != nil
            let due = components.flatMap { value in
                var components = value
                var dueCalendar = components.calendar ?? calendar
                let timeZone = hasTime ? (components.timeZone ?? calendar.timeZone) : calendar.timeZone
                components.timeZone = timeZone
                dueCalendar.timeZone = timeZone
                return dueCalendar.date(from: components)
            }
            let fields: [String: Any] = [
                "id": id,
                "title": reminder.title ?? "",
                "notes": reminder.notes ?? "",
                "listTitle": reminder.calendar?.title ?? "",
                "priority": reminder.priority,
                "dueDateKey": due.map { dateFormatter.string(from: $0) } ?? "",
                "dueHHMM": hasTime ? (due.map { timeFormatter.string(from: $0) } ?? "") : "",
                "isCompleted": reminder.isCompleted
            ]
            return (due ?? .distantFuture, reminder.priority == 0 ? Int.max : reminder.priority, fields)
        }.sorted { ($0.0, $0.1) < ($1.0, $1.1) }
            .map { $0.2 }
    }

    func setCompleted(id: String, completed: Bool) throws {
        guard status == .authorized else { throw ReminderError.unauthorized }
        guard let reminder = store.calendarItem(withIdentifier: id) as? EKReminder else {
            throw ReminderError.notFound
        }
        let completionDate = completed ? (reminder.completionDate ?? Date()) : nil
        reminder.isCompleted = completed
        reminder.completionDate = completionDate
        try store.save(reminder, commit: true)
    }

    func createReminder(title: String, dateKey: String?, slotId: String?, notes: String?) throws {
        guard status == .authorized else { throw ReminderError.unauthorized }
        let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { throw ReminderError.invalidInput }
        guard let destination = store.defaultCalendarForNewReminders() else { throw ReminderError.noList }

        let reminder = EKReminder(eventStore: store)
        reminder.calendar = destination
        reminder.title = title
        reminder.notes = notes

        if let dateKey {
            guard let day = date(from: dateKey) else { throw ReminderError.invalidInput }
            var due = calendar.dateComponents([.calendar, .timeZone, .year, .month, .day], from: day)
            switch slotId {
            case nil: break
            case "morning": (due.hour, due.minute) = (9, 0)
            case "lunch": (due.hour, due.minute) = (12, 0)
            case "afternoon": (due.hour, due.minute) = (14, 30)
            case "evening": (due.hour, due.minute) = (19, 0)
            default: throw ReminderError.invalidInput
            }
            // EventKit requires a start date for reminders that have a due date on iOS.
            reminder.startDateComponents = due
            reminder.dueDateComponents = due
        }
        try store.save(reminder, commit: true)
    }

    private func fetch(matching predicate: NSPredicate) async -> [EKReminder]? {
        await withCheckedContinuation { continuation in
            store.fetchReminders(matching: predicate) { reminders in
                continuation.resume(returning: reminders)
            }
        }
    }

    private func date(from dateKey: String) -> Date? {
        guard let date = dateFormatter.date(from: dateKey),
              dateFormatter.string(from: date) == dateKey else { return nil }
        return date
    }

    private func formatter(_ format: String) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = calendar
        formatter.timeZone = calendar.timeZone
        formatter.dateFormat = format
        return formatter
    }

    private enum ReminderError: LocalizedError {
        case unauthorized, notFound, invalidInput, noList

        var errorDescription: String? {
            switch self {
            case .unauthorized: return "请先授权 P5 Phone 访问提醒事项。"
            case .notFound: return "找不到这条提醒事项。"
            case .invalidInput: return "请检查提醒事项的标题、日期和时段。"
            case .noList: return "请先在系统提醒事项中设置默认列表。"
            }
        }
    }
}
