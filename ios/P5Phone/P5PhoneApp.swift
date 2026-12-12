import SwiftUI

@main
@MainActor
struct P5PhoneApp: App {
    @StateObject private var bridge = AppBridgeController.shared

    init() {
        _ = NotificationService.shared
    }

    var body: some Scene {
        WindowGroup {
            ContentView(bridge: bridge)
                .preferredColorScheme(.dark)
                .onOpenURL { bridge.handleDeepLink($0) }
        }
    }
}
