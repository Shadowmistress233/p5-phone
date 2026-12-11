import AppIntents
import Foundation

enum SlotOption: String, AppEnum {
    case morning, lunch, afternoon, evening

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "时段"
    static var caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .morning: "上午",
        .lunch: "午饭",
        .afternoon: "下午",
        .evening: "晚上"
    ]
}

struct P5Location: AppEntity, Decodable {
    let id: String
    let name: String

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "地点"
    static var defaultQuery = P5LocationQuery()
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct P5LocationQuery: EntityStringQuery {
    func entities(for identifiers: [String]) async throws -> [P5Location] {
        let locations = await availableLocations()
        return identifiers.compactMap { id in locations.first { $0.id == id } }
    }

    func entities(matching string: String) async throws -> [P5Location] {
        await availableLocations().filter {
            $0.name.localizedCaseInsensitiveContains(string) || $0.id.localizedCaseInsensitiveContains(string)
        }
    }

    func suggestedEntities() async throws -> [P5Location] {
        await availableLocations()
    }

    @MainActor
    private func availableLocations() -> [P5Location] {
        struct Mirror: Decodable {
            let locations: [P5Location]
        }

        var locations = [
            P5Location(id: "dorm", name: "宿舍"),
            P5Location(id: "academic-ab", name: "教学区 A/B 座"),
            P5Location(id: "canteen-1", name: "一食堂"),
            P5Location(id: "stadium", name: "操场 / 体育馆"),
            P5Location(id: "lushannanlu", name: "麓山南路")
        ]
        if let json = UserDefaults.standard.string(forKey: AppBridgeController.mirrorKey),
           let mirror = try? JSONDecoder().decode(Mirror.self, from: Data(json.utf8)) {
            for location in mirror.locations {
                if let index = locations.firstIndex(where: { $0.id == location.id }) {
                    locations[index] = location
                } else {
                    locations.append(location)
                }
            }
        }
        return locations
    }
}

struct OpenLocationIntent: AppIntent {
    static var title: LocalizedStringResource = "打开地点选项"
    static var openAppWhenRun: Bool = true

    @Parameter(title: "地点")
    var location: P5Location

    @MainActor
    func perform() async throws -> some IntentResult {
        AppBridgeController.shared.dispatch(.openMap(locationId: location.id))
        return .result()
    }
}

struct AddSlotTaskIntent: AppIntent {
    static var title: LocalizedStringResource = "添加今日待办"
    static var openAppWhenRun: Bool = true

    @Parameter(title: "待办")
    var text: String

    @Parameter(title: "时段")
    var slot: SlotOption?

    @MainActor
    func perform() async throws -> some IntentResult {
        AppBridgeController.shared.dispatch(.addTask(text: text, slotId: slot?.rawValue))
        return .result()
    }
}

struct IncrementQuestIntent: AppIntent {
    static var title: LocalizedStringResource = "记录委托进度"
    static var openAppWhenRun: Bool = true

    @Parameter(title: "委托 ID")
    var questId: String

    @Parameter(title: "子项 ID")
    var subtaskId: String?

    @Parameter(title: "增量", default: 1)
    var delta: Int

    @MainActor
    func perform() async throws -> some IntentResult {
        AppBridgeController.shared.dispatch(.stepQuest(questId: questId, subtaskId: subtaskId, delta: delta))
        return .result()
    }
}

struct P5AppShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: OpenLocationIntent(),
            phrases: ["用\(.applicationName)打开地点选项"],
            shortTitle: "打开地点选项",
            systemImageName: "map"
        )
        AppShortcut(
            intent: AddSlotTaskIntent(),
            phrases: ["用\(.applicationName)添加今日待办"],
            shortTitle: "添加今日待办",
            systemImageName: "checklist"
        )
        AppShortcut(
            intent: IncrementQuestIntent(),
            phrases: ["用\(.applicationName)记录委托进度"],
            shortTitle: "记录委托进度",
            systemImageName: "plus.circle"
        )
    }
}
