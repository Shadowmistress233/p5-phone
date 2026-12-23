import UIKit

@MainActor
enum HapticsService {
    private static let lightImpact = UIImpactFeedbackGenerator(style: .light)
    private static let mediumImpact = UIImpactFeedbackGenerator(style: .medium)
    private static let heavyImpact = UIImpactFeedbackGenerator(style: .heavy)
    private static let selectionFeedback = UISelectionFeedbackGenerator()
    private static let notificationFeedback = UINotificationFeedbackGenerator()

    static func prepareAll() {
        lightImpact.prepare()
        mediumImpact.prepare()
        selectionFeedback.prepare()
    }

    static func play(_ style: String) {
        switch style {
        case "prepare":
            prepareAll()
        case "light":
            lightImpact.impactOccurred()
            lightImpact.prepare()
        case "medium":
            mediumImpact.impactOccurred()
            mediumImpact.prepare()
        case "heavy":
            heavyImpact.impactOccurred()
            heavyImpact.prepare()
        case "selection":
            selectionFeedback.selectionChanged()
            selectionFeedback.prepare()
        case "success":
            notificationFeedback.notificationOccurred(.success)
            notificationFeedback.prepare()
        case "warning":
            notificationFeedback.notificationOccurred(.warning)
            notificationFeedback.prepare()
        default:
            break
        }
    }
}
