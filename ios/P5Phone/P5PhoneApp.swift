import SwiftUI

@main
@MainActor
struct P5PhoneApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var bridge = AppBridgeController.shared

    init() {
        _ = NotificationService.shared
    }

    var body: some Scene {
        WindowGroup {
            ContentView(bridge: bridge)
                .preferredColorScheme(.dark)
                .onOpenURL { bridge.handleDeepLink($0) }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active {
                        bridge.notifyAppForeground()
                    }
                }
        }
    }
}
